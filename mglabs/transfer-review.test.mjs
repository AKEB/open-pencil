import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('154 | a designer reviews conversion losses before writing and cannot approve a replaced input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'migration-'))
  const source = join(dir, 'input.fig'),
    out = join(dir, 'export.penpot')
  const run = async (option) => {
    const p = Bun.spawn(
      [process.execPath, join(import.meta.dir, 'interchange.mjs'), source, out, option],
      {
        stdout: 'pipe',
        stderr: 'ignore'
      }
    )
    return { report: await new Response(p.stdout).text(), status: await p.exited }
  }
  try {
    await writeFile(
      source,
      await readFile(join(import.meta.dir, '..', 'tests/fixtures/handoff/offers.fig'))
    )
    const preview = await run('--preview')
    expect(preview.status).toBe(0)
    const { approval, warnings, review } = JSON.parse(preview.report)
    expect(Array.isArray(warnings)).toBe(true)
    expect(Object.values(review.issues).reduce((a, b) => a + b, 0)).toBe(warnings.length)
    expect(review.inputSHA256).toHaveLength(64)
    expect(review.requiresReview).toBe(warnings.length > 0)
    expect(await readdir(dir)).toEqual(['input.fig'])
    await writeFile(
      source,
      await readFile(join(import.meta.dir, '..', 'tests/fixtures/handoff/rooms.fig'))
    )
    expect((await run('--accept=' + approval)).status).not.toBe(0)
    expect(await readdir(dir)).toEqual(['input.fig'])
    const decision = '--accept=' + JSON.parse((await run('--preview')).report).approval
    expect((await run(decision)).status).toBe(0)
    const copy = await readFile(out)
    expect((await run(decision)).status).not.toBe(0)
    expect(await readFile(out)).toEqual(copy)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 45000)
