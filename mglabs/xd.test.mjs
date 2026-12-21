import { expect, test } from 'bun:test'

import { zipSync, strToU8 } from 'fflate'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { xdImport } from './interchange.mjs'

function example(missing = false, matrix = {}, caption = {}) {
  const artboards = {
    basket: { name: 'Корзина', x: -230, y: 10, width: 200, height: 350 },
    paid: { name: 'Оплачено', x: 215, y: 10, width: 200, height: 350 }
  }
  const file = (data) => strToU8(JSON.stringify(data))
  const files = { 'resources/graphics/graphicContent.agc': file({ artboards }) }
  for (const [id, { x, y, name }] of Object.entries(artboards)) {
    if (missing && id === 'paid') continue
    const button = {
      type: 'shape',
      name: 'Button',
      shape: { type: 'rect', width: 150, height: 48 },
      style: {
        fill: { type: 'solid', color: { mode: 'RGB', value: { r: 255, g: 0, b: 0 } } },
        filters: [{ type: 'blur' }]
      }
    }
    const label = {
      type: 'text',
      name: 'Heading',
      text: { rawText: name },
      transform: { tx: 15, ty: 24 },
      ...caption
    }
    const group = {
      type: 'group',
      transform: { ...matrix, tx: x + 20, ty: y + 80 },
      group: { children: [button, label] }
    }
    files['artwork/artboard-' + id + '/graphics/graphicContent.agc'] = file({
      children: [{ type: 'artboard', id, artboard: { children: [group] } }]
    })
  }
  return zipSync(files)
}
test('a designer delivers both XD screens as editable layers, retains local coordinates, sees omitted effects and keeps the source', async () => {
  await initCodec()
  const bytes = example(),
    original = bytes.slice()
  const { graph, warnings } = xdImport(bytes)
  expect(bytes).toEqual(original)
  expect(warnings).toContain('Button: unsupported filters')
  const reopened = await parseFigFile(Uint8Array.from(await exportFigFile(graph)).buffer)
  const screens = reopened.getChildren(reopened.getPages()[0].id)
  expect(screens.map((s) => [s.name, s.x])).toEqual([
    ['Корзина', -230],
    ['Оплачено', 215]
  ])
  for (const screen of screens) {
    const [group] = reopened.getChildren(screen.id)
    expect(group.type).toBe('GROUP')
    const [button, label] = reopened.getChildren(group.id)
    expect([group.x + button.x, group.y + button.y, button.width, button.fills[0].color.r]).toEqual(
      [20, 80, 150, 1]
    )
    expect([group.x + label.x, group.y + label.y, label.text]).toEqual([35, 88, screen.name])
  }
})
test('an XD missing the confirmation artboard cannot be delivered as a complete checkout', () => {
  expect(() => xdImport(example(true))).toThrow()
})

test('a rotated XD group retains its transformed centre, scale and editable heading', () => {
  const { graph } = xdImport(example(false, { a: 0, b: 2, c: -2, d: 0 }))
  const screen = graph.getChildren(graph.getPages()[0].id)[0]
  const group = graph.getChildren(screen.id)[0]
  const [button, text] = graph.getChildren(group.id)
  expect(button.rotation).toBeCloseTo(90)
  expect(button.width).toBe(300)
  expect(group.x + button.x + button.width / 2).toBeCloseTo(20 - 48)
  expect(group.y + button.y + button.height / 2).toBeCloseTo(80 + 150)
  expect(text.type).toBe('TEXT')
  expect(text.text).toBe('Корзина')
})

test('a skewed XD button retains all four corner positions and editable text instead of turning into an enlarged rectangle', async () => {
  await initCodec()
  const { graph: imported } = xdImport(example(false, { a: 1, b: 0, c: -0.5, d: 1 }))
  const graph = await parseFigFile((await exportFigFile(imported)).slice().buffer)
  const screen = graph.getChildren(graph.getPages()[0].id)[0]
  const group = graph.getChildren(screen.id)[0]
  const [button, title] = graph.getChildren(group.id)
  expect(button.width).toBe(174)
  expect(group.x + button.x).toBe(-4)
  const [a, c, x, b, d, y] = JSON.parse(button.pluginData.find((p) => p.key === 'xdAffine').value)
  const points = [
    [0, 0],
    [150, 0],
    [0, 48],
    [150, 48]
  ].map(([u, v]) => [
    group.x + button.x + a * u + c * v + x,
    group.y + button.y + b * u + d * v + y
  ])
  expect(points).toEqual([
    [20, 80],
    [170, 80],
    [-4, 128],
    [146, 128]
  ])
  expect(graph.getChildren(title.id)[0].text).toBe('Корзина')
})

test('a bilingual shop keeps a two-line XD heading on the supplied baseline grid after .fig handoff', async () => {
  await initCodec()
  const caption = {
    style: { font: { size: 20, family: 'Inter' } },
    text: {
      rawText: 'Заказ\nSale',
      frame: { x: 4, y: -15, width: 100, height: 52 },
      paragraphs: [
        { lines: [[{ x: 4, y: 1, from: 0, to: 5 }], [{ x: 4, y: 27, from: 6, to: 10 }]] }
      ]
    },
    meta: {
      ux: {
        rangedStyles: [
          { length: 6, fontSize: 20, fontStyle: 'Regular' },
          { length: 4, fontSize: 18, fontStyle: 'Bold Italic' }
        ]
      }
    }
  }
  const { graph } = xdImport(example(false, {}, caption))
  const file = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const page = file.getPages()[0]
  const screen = file.getChildren(page.id)[0]
  const group = file.getChildren(screen.id)[0]
  const label = file.getChildren(group.id)[1]
  expect(group.x + label.x).toBe(39)
  expect(group.y + label.y).toBe(89)
  expect(label).toMatchObject({
    type: 'TEXT',
    fontSize: 20,
    width: 100,
    height: 52,
    text: 'Заказ\nSale',
    lineHeight: { unit: 'PIXELS', value: 26 }
  })
  expect(label.styleRuns.find((run) => run.start === 6)?.style).toMatchObject({
    fontWeight: 700,
    italic: true,
    fontSize: 18
  })
})

test('a headline positioned on a baseline uses the measured advance and ascent without shifting the price', () => {
  const input = example(
    false,
    {},
    {
      style: { font: { family: 'Arial', size: 20 } },
      text: {
        rawText: '99 USD',
        frame: { type: 'positioned' },
        paragraphs: [{ lines: [[{ x: 4, y: 3 }]] }]
      }
    }
  )
  const { graph } = xdImport(input, ({ text, family, size }) => {
    expect([text, family, size]).toEqual(['99 USD', 'Arial', 20])
    return { ascent: 17, descent: 4, width: 73.25 }
  })
  const group = graph.getChildren(graph.getChildren(graph.getPages()[0].id)[0].id)[0]
  const price = graph.getChildren(group.id)[1]
  expect([group.x + price.x, group.y + price.y + 17, price.width, price.height]).toEqual([
    39, 107, 73.25, 21
  ])
})
