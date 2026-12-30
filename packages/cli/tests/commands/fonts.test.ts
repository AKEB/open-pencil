import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { requireBuiltWorkspacePackages } from '#cli-tests/helpers/paths'
import { runCLI } from '#cli-tests/helpers/run'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import type { DocumentFontStatus } from '@open-pencil/core/text'
import { FONT_FIXTURES } from '@open-pencil/test-support/fonts/files'
import { repoPath } from '@open-pencil/test-support/paths'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'
requireBuiltWorkspacePackages()
setDefaultTimeout(30_000)

const GOLD = repoPath('tests/fixtures/gold-preview.fig')
const io = new IORegistry(BUILTIN_IO_FORMATS)

async function createFontFixture(fontFamily: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'open-pencil-fonts-cli-'))
  const path = join(directory, 'fonts.fig')
  const graph = makeSceneGraph('Fonts')
  graph.createNode('TEXT', firstPageId(graph), { text: 'Hello', fontFamily, fontWeight: 400 })
  const result = await io.writeDocument('fig', graph)
  await Bun.write(path, result.data as Uint8Array)
  return path
}

test('reports bundled fonts as available', async () => {
  const { stdout, stderr, exitCode } = await runCLI(['fonts', GOLD, '--json'])
  expect(stderr).toBe('')
  expect(exitCode).toBe(0)
  const data: DocumentFontStatus = JSON.parse(stdout)
  expect(data.faithful).toBe(true)
  expect(data.faces.every((face) => face.source === 'bundled')).toBe(true)
})

test('reports fonts installed in the folders OPENPENCIL_FONT_DIRS names', async () => {
  const fixture = await createFontFixture('Noto Sans CJK SC')
  const fonts = await mkdtemp(join(tmpdir(), 'open-pencil-installed-fonts-'))
  await copyFile(FONT_FIXTURES.cjk, join(fonts, 'NotoSansCJK-Test.otf'))
  const { stdout, stderr, exitCode } = await runCLI(['fonts', fixture, '--json'], {
    env: { OPENPENCIL_FONT_DIRS: fonts }
  })
  expect(stderr).toBe('')
  expect(exitCode).toBe(0)
  const data: DocumentFontStatus = JSON.parse(stdout)
  expect(data.faithful).toBe(true)
  expect(data.faces.map(({ family, source }) => ({ family, source }))).toEqual([
    { family: 'Noto Sans CJK SC', source: 'local' }
  ])
})

describe('fonts CLI', () => {
  test('reports unavailable fonts without network access', async () => {
    const fixture = await createFontFixture('Definitely Missing Font')
    const { stdout, stderr, exitCode } = await runCLI(['fonts', fixture, '--json'])
    expect(stderr).toBe('')
    expect(exitCode).toBe(0)
    const data: DocumentFontStatus = JSON.parse(stdout)
    expect(data.faithful).toBe(false)
    // A shared test process can already have Inter loaded when writing the fixture.
    // In that case FIG carries glyphs for the CLI to draw until the first edit.
    const saved = await parseFigFile(await Bun.file(fixture).arrayBuffer())
    const text = saved.getChildren(firstPageId(saved))[0]
    expect(text.fontFamily).toBe('Definitely Missing Font')
    expect(data.issues).toHaveLength(1)
    expect(data.issues[0]).toMatchObject({
      family: 'Definitely Missing Font',
      source: null,
      status: text.derivedTextGlyphs?.length ? 'saved-glyphs' : 'substituted',
      substituteFamily: 'Inter'
    })
  })
  test('uses the standard human-readable formatter', async () => {
    const { stdout, stderr, exitCode } = await runCLI(['fonts', GOLD])
    expect(stderr).toBe('')
    expect(exitCode).toBe(0)
    expect(stdout).toContain('font faces')
    expect(stdout).toContain('Faithful: yes')
    expect(stdout).toContain('[Inter]')
  })
})
