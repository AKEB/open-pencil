import { test, expect } from 'bun:test'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { layoutAuthoredNodes } from '@open-pencil/core/layout'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { inspectProperties } from '@/app/editor/handoff/inspect'

await initCodec()
async function reopen(graph) {
  return parseFigFile((await exportFigFile(graph)).slice().buffer)
}
function find(graph, name) {
  const matches = [...graph.getAllNodes()].filter((n) => n.name === name)
  expect(matches.length).toBe(1)
  return matches[0]
}
test('T021 T023 T024 T025 T026 T031 | a designer revises a mobile offer without unlocking the logo, unveiling the embargoed price or changing the desktop offer', async () => {
  const g = new SceneGraph()
  const section = g.createNode('SECTION', g.getPages()[0].id, { name: 'Retail' })
  const phone = g.createNode('FRAME', section.id, {
    name: 'Mobile offer',
    width: 375,
    height: 120,
    clipsContent: true
  })
  g.createNode('RECTANGLE', phone.id, { name: 'Logo', locked: true })
  g.createNode('TEXT', phone.id, { name: 'Future offer', text: '150', visible: false })
  g.createNode('TEXT', phone.id, { name: 'New price', text: '199' })
  const desk = g.addPage('Desktop')
  g.createNode('TEXT', desk.id, { name: 'Desktop price', text: '279' })
  const editor = await reopen(g)
  editor.updateNode(find(editor, 'New price').id, { text: '189' })
  const copy = await reopen(editor)
  expect(copy.getPages()).toHaveLength(2)
  expect(find(copy, 'Desktop price').text).toBe('279')
  expect(find(copy, 'New price').text).toBe('189')
  expect(find(copy, 'Logo').locked).toBe(true)
  expect(find(copy, 'Future offer')).toMatchObject({ text: '150', visible: false })
  expect(find(copy, 'Mobile offer')).toMatchObject({
    parentId: find(copy, 'Retail').id,
    clipsContent: true,
    width: 375
  })
})

const red = { r: 1, g: 0, b: 0, a: 1 },
  blue = { r: 0, g: 0, b: 1, a: 1 }
test.each(['GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND'])(
  'T041 T042 T043 T045 T046 T047 T049 | the %s badge keeps the gradient above the solid colour and asymmetric rounded corners after a resize',
  async (type) => {
    const g = new SceneGraph()
    const stops = [
      { position: 0, color: red },
      { position: 1, color: blue }
    ]
    const shape = {
      independentCorners: true,
      topLeftRadius: 4,
      topRightRadius: 8,
      bottomRightRadius: 12,
      bottomLeftRadius: 16,
      cornerSmoothing: 0.5,
      blendMode: 'MULTIPLY'
    }
    g.createNode('RECTANGLE', g.getPages()[0].id, {
      name: 'Discount',
      ...shape,
      width: 96,
      height: 80,
      fills: [
        { type: 'SOLID', color: red, opacity: 1, visible: true },
        {
          type,
          color: blue,
          visible: true,
          opacity: 0.5,
          gradientStops: stops,
          gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
        }
      ]
    })
    const edit = await reopen(g)
    edit.updateNode(find(edit, 'Discount').id, { width: 164 })
    const badge = find(await reopen(edit), 'Discount')
    expect(badge).toMatchObject({ ...shape, width: 164 })
    expect(badge.fills.map((f) => f.type)).toEqual(['SOLID', type])
    expect(badge.fills[1].gradientStops).toEqual(stops)
    expect(badge.fills[1].opacity).toBeCloseTo(0.5)
  }
)

test('T050 T051 T052 T053 | a new badge retains both shadows and their order, including disabled background blur', async () => {
  const g = new SceneGraph()
  const effects = ['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR'].map(
    (type, i) => ({
      type,
      radius: i + 3,
      visible: i !== 3,
      offset: { x: 2, y: 4 },
      color: blue,
      spread: 0
    })
  )
  g.createNode('RECTANGLE', g.getPages()[0].id, { name: 'Paid', effects })
  const layer = find(await reopen(g), 'Paid')
  expect(layer.effects.map(({ type, radius, visible }) => [type, radius, visible])).toEqual([
    ['DROP_SHADOW', 3, true],
    ['INNER_SHADOW', 4, true],
    ['FOREGROUND_BLUR', 5, true],
    ['BACKGROUND_BLUR', 6, false]
  ])
  expect(layer.effects[0].offset).toEqual({ x: 2, y: 4 })
})
test('T057 T058 T059 T060 T061 T062 T063 T158 | a developer can read the typography of a mixed Cyrillic label after handoff while the original copy stays editable', async () => {
  const g = new SceneGraph()
  const text = 'Заказ готов'
  g.createNode('TEXT', g.getPages()[0].id, {
    name: 'Status',
    width: 260,
    height: 32,
    text,
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: 400,
    textCase: 'UPPER',
    textDecoration: 'UNDERLINE',
    textAutoResize: 'HEIGHT',
    lineHeight: { unit: 'PERCENT', value: 140 },
    letterSpacing: { unit: 'PERCENT', value: 2 },
    styleRuns: [{ start: 0, length: 5, style: { fontWeight: 700 } }],
    fontVariations: [{ axis: 'wght', value: 450 }]
  })
  const result = await reopen(g)
  const title = find(result, 'Status')
  expect(title).toMatchObject({
    text,
    textCase: 'UPPER',
    textDecoration: 'UNDERLINE',
    textAutoResize: 'HEIGHT'
  })
  expect(title.fontVariations).toContainEqual({ axis: 'wght', value: 450 })
  const report = inspectProperties(result, title)
  expect(report.css).toContain('line-height: 140%')
  expect(report.css).toContain('letter-spacing: 0.02em')
  expect(report.rows.find(([part]) => part === 'Заказ')?.[1]).toContain('font-weight: 700')
})
test.each([320, 768, 1440])(
  'F004 T068 T069 T070 T071 T072 T073 T074 | a %dpx checkout stretches the name while preserving the fixed price and hugging both rows',
  async (width) => {
    const g = new SceneGraph()
    const outer = g.createNode('FRAME', g.getPages()[0].id, {
      name: 'Receipt',
      layoutMode: 'VERTICAL',
      width,
      primaryAxisSizing: 'HUG',
      itemSpacing: 8,
      paddingTop: 8,
      paddingBottom: 12
    })
    for (const title of ['Tea', 'Coffee']) {
      const row = g.createNode('FRAME', outer.id, {
        name: title,
        layoutMode: 'HORIZONTAL',
        layoutAlignSelf: 'STRETCH',
        height: 48,
        width,
        itemSpacing: 12,
        paddingLeft: 16,
        paddingRight: 16
      })
      g.createNode('RECTANGLE', row.id, {
        name: title + ' title',
        height: 32,
        width: 60,
        layoutGrow: 1
      })
      g.createNode('RECTANGLE', row.id, { name: title + ' amount', height: 32, width: 80 })
    }
    layoutAuthoredNodes(g, [outer.id])
    const reopened = await reopen(g)
    expect(find(reopened, 'Receipt').height).toBe(124)
    expect(find(reopened, 'Coffee').y).toBe(64)
    expect(find(reopened, 'Tea title')).toMatchObject({ x: 16, width: width - 124 })
    expect(find(reopened, 'Coffee amount')).toMatchObject({ width: 80, x: width - 96 })
  }
)
