import { expect, test } from 'bun:test'

import { createEditor, ReadOnlyDocumentError } from '@open-pencil/core'
import { renderRoots } from '@open-pencil/core/design-jsx'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg'
import {
  reconcileRenderedLayers,
  DESIGN_JSX_ELEMENTS,
  DESIGN_JSX_HELPERS,
  transformDesignJSXProgram
} from '@open-pencil/design-jsx'
import { Fragment } from '@open-pencil/design-jsx/jsx-runtime'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { convertDesignJSXRoots } from '@/app/code/sandbox/convert'
import { resolveDesignJSXValidationLimits } from '@/app/code/sandbox/types'
import { validateDesignJSXOutput } from '@/app/code/sandbox/validate'
import { runDesignJSX } from '@/app/code/sandbox/worker/run'
import { inspectProperties } from '@/app/editor/handoff/inspect'

test('F003 | the checkout badge can be grouped, moved, ungrouped and restored without moving the neighbouring artwork', () => {
  const editor = createEditor()
  const g = editor.graph,
    page = editor.state.currentPageId
  const parts = [10, 70, 260].map((x) =>
    g.getNode(editor.createShape('RECTANGLE', x, 15, 40, 20, page))
  )
  editor.select(parts.slice(0, 2).map((n) => n.id))
  editor.groupSelected()
  const [group] = editor.state.selectedIds
  expect(g.getChildren(group)).toHaveLength(2)
  editor.nudgeSelected(10, 5)
  editor.ungroupSelected()
  expect(g.getChildren(page).map((n) => [n.x, n.y])).toEqual([
    [20, 20],
    [80, 20],
    [260, 15]
  ])
  editor.undoAction()
  expect(editor.graph.getChildren(group)).toHaveLength(2)
  expect(g.getNode(group).x).toBe(20)
  editor.undoAction()
  expect(g.getNode(group).x).toBe(10)
  editor.redoAction()
  expect(g.getNode(group).x).toBe(20)
  editor.redoAction()
  expect(g.getChildren(page).map((n) => [n.x, n.y])).toEqual([
    [20, 20],
    [80, 20],
    [260, 15]
  ])
})
test('T022 F014 T156 F079 | a viewer finds a nested icon, inspects its real dimensions and exports only it, without edit rights', () => {
  const editor = createEditor()
  const g = editor.graph,
    page = editor.state.currentPageId
  const cart = g.createNode('FRAME', page, { name: 'Cart' })
  const icon = g.createNode('RECTANGLE', cart.id, {
    name: 'Payment badge',
    width: 76,
    height: 29,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
  })
  g.createNode('TEXT', cart.id, { text: 'Private price' })
  editor.setReadOnly(true)
  const hits = new FigmaAPI(g).currentPage.findAll((n) => n.name.includes('badge'))
  expect(hits.map((n) => n.id)).toEqual([icon.id])
  editor.select([hits[0].id])
  const ids = [...editor.state.selectedIds]
  const { css } = inspectProperties(g, g.getNode(ids[0]))
  expect(css).toContain('width: 76px')
  expect(css).toContain('height: 29px')
  const svg = renderNodesToSVG(g, page, ids)
  expect(svg).toContain('<svg')
  expect(svg).toContain('width="76"')
  expect(svg).not.toContain('Private price')
  expect(() => editor.deleteSelected()).toThrow(ReadOnlyDocumentError)
  expect(g.getChildren(cart.id)).toHaveLength(2)
})
test('F029 | an author passes a JSX frame through a fig file, the receiver runs its loop and gets three editable cards', async () => {
  await initCodec()
  const editor = createEditor()
  const source =
    '<Frame name="Shop">{[1,2,3].map(n=><Frame name={"Card "+n} w={50*n} h={40}/>)}</Frame>'
  const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
    pluginData: [{ pluginId: 'mglabs-code', key: 'jsx', value: source }]
  })
  const sibling = editor.graph.createNode('FRAME', editor.state.currentPageId, {
    name: 'Private cart',
    width: 290
  })
  const restored = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  const saved = restored
    .getNode(frame.id)
    .pluginData.find((x) => x.pluginId === 'mglabs-code' && x.key === 'jsx')
  expect(saved.value).toBe(source)
  expect(restored.getChildren(frame.id)).toHaveLength(0)
  // Only the static program above runs here. The browser uses an isolated worker.
  const program = transformDesignJSXProgram(saved.value)
  const limits = resolveDesignJSXValidationLimits({})
  const result = runDesignJSX({
    id: 'shop',
    code: program.code,
    elements: Object.fromEntries(
      DESIGN_JSX_ELEMENTS.map(({ name, runtimeType }) => [name, runtimeType])
    ),
    helpers: DESIGN_JSX_HELPERS.map(({ name }) => name),
    limits
  })
  expect(result.ok).toBe(true)
  const [shop] = convertDesignJSXRoots(
    validateDesignJSXOutput(result.value, limits),
    program.lineOffset,
    result.collections
  )
  expect(shop.children.map((c) => [c.props.name, c.props.w])).toEqual([
    ['Card 1', 50],
    ['Card 2', 100],
    ['Card 3', 150]
  ])
  const rendered = await renderRoots(restored, Fragment({ children: [shop] }), {
    parentId: restored.getNode(frame.id).parentId
  })
  const { rootIds } = reconcileRenderedLayers(
    restored,
    [frame.id],
    rendered.map((r) => r.id),
    rendered[0].keepChildrenIds
  )
  const cards = restored.getChildren(rootIds[0])
  expect(cards.map((n) => n.width)).toEqual([50, 100, 150])
  restored.updateNode(cards[1].id, { width: 120 })
  expect(restored.getChildren(rootIds[0]).map((n) => n.width)).toEqual([50, 120, 150])
  expect(restored.getNode(sibling.id).width).toBe(290)
})
