import { describe, test, expect } from 'bun:test'

import { setupTextEdit } from '#core-tests/helpers/text/edit'

import type { DerivedTextGlyph } from '@open-pencil/scene-graph'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

import { fontManager } from '#core/text/font/manager'

function straightTextPathNetwork() {
  return {
    vertices: [
      { x: 0, y: 20 },
      { x: 200, y: 20 }
    ],
    segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
    regions: []
  }
}

async function setupPathText() {
  const font = await fontManager.fetchBundledFont('/InterVariable.ttf')
  expect(font).toBeTruthy()
  if (!font) return null
  await fontManager.markLoaded('Inter', 'Regular', font)

  const setupResult = setupTextEdit()
  const glyphs: DerivedTextGlyph[] = [
    { commandsBlob: new Uint8Array([0]), x: 20, y: 20, fontSize: 20, rotation: 0 },
    { commandsBlob: new Uint8Array([0]), x: 40, y: 20, fontSize: 20, rotation: 0 }
  ]
  setupResult.graph.updateNode(setupResult.textNode.id, {
    text: 'AB',
    fontFamily: 'Inter',
    fontSize: 20,
    width: 200,
    height: 40,
    textPathData: {
      network: straightTextPathNetwork(),
      normalizedSize: { x: 200, y: 40 },
      tValue: 0,
      forward: true
    },
    textPathBox: { x: 0, y: 0, width: 200, height: 40 },
    derivedTextGlyphs: glyphs
  })
  return setupResult
}

describe('text edit undo on a path', () => {
  test('reflows live path-text edits and restores glyphs through undo and redo', async () => {
    const setupResult = await setupPathText()
    if (!setupResult) return
    const { graph, undo, textEditor, textNode, actions } = setupResult
    const originalGlyphs = structuredClone(
      expectDefined(getNodeOrThrow(graph, textNode.id).derivedTextGlyphs)
    )

    actions.startTextEditing(textNode.id)
    textEditor.insert('C', getNodeOrThrow(graph, textNode.id))
    actions.updateTextEditNode(textNode.id, {
      text: expectDefined(textEditor.state, 'text editor state').text
    })

    const liveGlyphs = expectDefined(getNodeOrThrow(graph, textNode.id).derivedTextGlyphs)
    expect(liveGlyphs).toHaveLength(3)
    expect(liveGlyphs).not.toEqual(originalGlyphs)

    actions.commitTextEdit()
    const committedGlyphs = structuredClone(
      expectDefined(getNodeOrThrow(graph, textNode.id).derivedTextGlyphs)
    )
    undo.undo()
    expect(getNodeOrThrow(graph, textNode.id).text).toBe('AB')
    expect(getNodeOrThrow(graph, textNode.id).derivedTextGlyphs).toEqual(originalGlyphs)

    undo.redo()
    expect(getNodeOrThrow(graph, textNode.id).text).toBe('ABC')
    expect(getNodeOrThrow(graph, textNode.id).derivedTextGlyphs).toEqual(committedGlyphs)
  })

  test('restores path identity when undoing an edit to empty text', async () => {
    const setupResult = await setupPathText()
    if (!setupResult) return
    const { graph, undo, textEditor, textNode, actions } = setupResult
    const originalPathData = structuredClone(
      expectDefined(getNodeOrThrow(graph, textNode.id).textPathData)
    )

    actions.startTextEditing(textNode.id)
    textEditor.selectAll()
    textEditor.backspace(getNodeOrThrow(graph, textNode.id))
    actions.updateTextEditNode(textNode.id, { text: '' })
    actions.commitTextEdit()

    expect(getNodeOrThrow(graph, textNode.id).textPathData).toBeNull()
    undo.undo()
    expect(getNodeOrThrow(graph, textNode.id).text).toBe('AB')
    expect(getNodeOrThrow(graph, textNode.id).textPathData).toEqual(originalPathData)
    undo.redo()
    expect(getNodeOrThrow(graph, textNode.id).text).toBe('')
    expect(getNodeOrThrow(graph, textNode.id).textPathData).toBeNull()
  })
})

test('a Cyrillic product label survives path editing, undo, redo and a fresh FIG open', async () => {
  const setup = expectDefined(await setupPathText())
  const { graph, undo, textEditor, textNode, actions } = setup
  actions.startTextEditing(textNode.id)
  textEditor.insert('Купить', getNodeOrThrow(graph, textNode.id))
  const expected = expectDefined(textEditor.state).text
  expect(expected).toContain('Купить')
  actions.updateTextEditNode(textNode.id, { text: expected })
  actions.commitTextEdit()
  undo.undo()
  expect(textNode.text).toBe('AB')
  undo.redo()
  expect(textNode.text).toBe(expected)
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const label = getNodeOrThrow(copy, textNode.id)
  expect(label.text).toBe(expected)
  expect(label.textPathData).toBeTruthy()
  expect(label.derivedTextGlyphs?.length).toBeGreaterThanOrEqual(6)
})

test('a typesetter resizes one letter on a curve and keeps editable runs and outlines after saving', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { graph, textNode, actions } = expectDefined(await setupPathText())
  const path = structuredClone(expectDefined(textNode.textPathData))
  path.network.segments[0].tangentStart = { x: 55, y: -20 }
  path.network.segments[0].tangentEnd = { x: -55, y: -20 }
  graph.updateNode(textNode.id, { textPathData: path })
  const font = expectDefined(await fontManager.fetchBundledFont('/InterVariable.ttf'))
  await fontManager.markLoaded('Inter', 'Bold', font)
  actions.startTextEditing(textNode.id)
  actions.updateTextEditNode(textNode.id, {
    styleRuns: [{ start: 1, length: 1, style: { fontSize: 32, fontWeight: 700 } }]
  })
  const metrics = () =>
    expectDefined(textNode.derivedTextGlyphs).map((g) => [g.fontSize, g.firstCharacter])
  expect(metrics()).toEqual([
    [20, 0],
    [32, 1]
  ])
  expect(textNode.textPathData).toBeTruthy()
  actions.commitTextEdit()
  expect(metrics()).toEqual([
    [20, 0],
    [32, 1]
  ])
  await initCodec()
  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const saved = getNodeOrThrow(reopened, textNode.id)
  expect(saved.textPathData).toBeTruthy()
  expect(saved.styleRuns.some((r) => r.style.fontSize === 32 && r.style.fontWeight === 700)).toBe(
    true
  )
  expect(saved.derivedTextGlyphs?.map((g) => g.fontSize)).toEqual([20, 32])
})

test('a packaging designer bends a Cyrillic label, places the caret, and sends outlines to a printer without that font', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { renderNodesToSVG } = await import('#core/io/formats/svg/export')
  const { graph, textNode, actions, textEditor } = expectDefined(await setupPathText())
  const path = structuredClone(expectDefined(textNode.textPathData))
  path.network.segments[0].tangentStart = { x: 55, y: -18 }
  path.network.segments[0].tangentEnd = { x: -55, y: -18 }
  graph.updateNode(textNode.id, { textPathData: path })
  actions.startTextEditing(textNode.id)
  textEditor.insert('Цена', textNode)
  const label = expectDefined(textEditor.state).text
  actions.updateTextEditNode(textNode.id, { text: label })
  const glyphs = expectDefined(textNode.derivedTextGlyphs)
  expect(glyphs.some((g) => Math.abs(g.rotation ?? 0) > 0.03)).toBe(true)
  const glyph = glyphs[2]
  textEditor.setCursorAt(glyph.x, glyph.y)
  const caret = expectDefined(textEditor.getPathCaret())
  expect(expectDefined(textEditor.state).cursor).toBe(2)
  expect(Math.abs(caret.from.x - caret.to.x)).toBeGreaterThan(0.2)
  actions.commitTextEdit()
  await initCodec()
  const fresh = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const svg = expectDefined(renderNodesToSVG(fresh, fresh.getPages()[0].id, [textNode.id]))
  expect(svg).toContain('aria-label="' + label + '"')
  expect(svg).not.toContain('<text')
  expect(svg.match(/<path /g)?.length).toBe(glyphs.length)
  expect(svg).toContain('rotate(')
  expect(svg).not.toMatch(/NaN|Infinity/)
  const mixed = getNodeOrThrow(fresh, textNode.id)
  const originalGlyphs = expectDefined(mixed.derivedTextGlyphs)
  fresh.updateNode(mixed.id, {
    derivedTextGlyphs: originalGlyphs,
    styleRuns: [
      {
        start: 0,
        length: 2,
        style: {
          fontWeight: 700,
          fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 1, g: 0, b: 0, a: 1 } }]
        }
      }
    ]
  })
  const print = expectDefined(renderNodesToSVG(fresh, fresh.getPages()[0].id, [mixed.id]))
  expect(print.match(/<path /g)?.length).toBe(glyphs.length)
  expect(print.match(/fill="#ff0000"/gi)?.length).toBe(2)
  expect(print).toContain('rotate(')
})
