import { test, expect } from 'bun:test'
import { mkdtemp, mkdir, symlink, readFile, writeFile, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
test('a missing second checkout on one architecture prevents signing the whole desktop batch', async () => {
  await initCodec()
  const root = fileURLToPath(new URL('../', import.meta.url))
  const dir = await mkdtemp(join(tmpdir(), 'desktop-gate-'))
  const gate = join(root, 'tools/release/release-packages/src/native/mglabs/verify-saves.sh')
  const run = async () => {
    const proc = Bun.spawn(['bash', gate], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    const error = await new Response(proc.stderr).text()
    return { code: await proc.exited, error }
  }
  try {
    for (const link of ['tests', 'mglabs']) await symlink(join(root, link), join(dir, link), 'dir')
    let bytes = await readFile(join(root, 'tests/fixtures/handoff/offers.fig'))
    for (let pass = 1; pass <= 2; pass++) {
      const editor = createEditor()
      editor.replaceGraph(await parseFigFile(Uint8Array.from(bytes).buffer))
      editor.select(editor.graph.getChildren(editor.graph.getPages()[0].id).map((n) => n.id))
      editor.duplicateSelected()
      bytes = Buffer.from(await exportFigFile(editor.graph))
      for (const platform of ['linux-x64', 'linux-arm64', 'windows-x64', 'windows-arm64']) {
        const folder = join(dir, 'saved', 'save-check-' + platform)
        await mkdir(folder, { recursive: true })
        await writeFile(join(folder, 'pass-' + pass + '.fig'), bytes)
      }
    }
    const result = await run()
    expect(result.code, result.error).toBe(0)
    const linux = join(dir, 'saved', 'save-check-linux-x64')
    await copyFile(join(linux, 'pass-1.fig'), join(linux, 'pass-2.fig'))
    expect((await run()).code).not.toBe(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 90000)
