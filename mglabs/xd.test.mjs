import { expect, test } from 'bun:test'

import { zipSync, strToU8 } from 'fflate'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { xdImport } from './interchange.mjs'

function example(missing = false) {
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
      transform: { tx: 15, ty: 24 }
    }
    const group = {
      type: 'group',
      transform: { tx: x + 20, ty: y + 80 },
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
    const [button, label] = reopened.getChildren(screen.id)
    expect([button.x, button.y, button.width, button.fills[0].color.r]).toEqual([20, 80, 150, 1])
    expect([label.x, label.y, label.text]).toEqual([35, 88, screen.name])
  }
})
test('an XD missing the confirmation artboard cannot be delivered as a complete checkout', () => {
  expect(() => xdImport(example(true))).toThrow()
})
