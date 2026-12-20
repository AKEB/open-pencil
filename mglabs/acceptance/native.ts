import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SceneGraph } from '@open-pencil/scene-graph'

import { nativeCode } from '@/app/editor/handoff/native'

// Business fixtures used by the actual SwiftUI, Compose and Flutter toolchains.
const destination = process.argv[2]
if (!destination) throw new Error('Supply an empty output directory')
await mkdir(destination, { recursive: true })
const graph = new SceneGraph()
const page = graph.getPages()[0].id
function solid(r: number, g: number, b: number) {
  return [{ type: 'SOLID' as const, opacity: 1, visible: true, color: { r, g, b, a: 1 } }]
}
const checkout = graph.createNode('FRAME', page, {
  width: 320,
  height: 60,
  layoutMode: 'HORIZONTAL',
  paddingLeft: 12,
  itemSpacing: 8,
  cornerRadius: 12,
  clipsContent: true,
  fills: solid(0.1, 0.3, 0.4)
})
graph.createNode('TEXT', checkout.id, {
  layoutGrow: 1,
  text: 'Pay "$5" \\(total)\nNow',
  fontSize: 17,
  width: 208,
  height: 48,
  fills: solid(1, 1, 1)
})
const offers = graph.createNode('FRAME', page, {
  width: 175,
  height: 100,
  layoutMode: 'HORIZONTAL',
  layoutWrap: 'WRAP',
  itemSpacing: 8,
  counterAxisSpacing: 12,
  fills: []
})
for (const [index, text] of ['New', 'Hot', 'Top'].entries()) {
  const badge = graph.createNode('FRAME', offers.id, {
    width: 80,
    height: 24,
    layoutMode: 'HORIZONTAL',
    fills: solid(index === 0 ? 1 : 0, index === 1 ? 1 : 0, index === 2 ? 1 : 0)
  })
  graph.createNode('TEXT', badge.id, {
    width: 70,
    height: 20,
    fontSize: 14,
    text,
    fills: solid(0, 0, 0)
  })
}
for (const [name, frame, width] of [
  ['checkout', checkout, 320],
  ['narrow', offers, 88],
  ['offers', offers, 175],
  ['wide', offers, 280]
] as const) {
  graph.updateNode(frame.id, { width })
  for (const [platform, ext] of [
    ['SwiftUI', 'swift'],
    ['Compose', 'kt'],
    ['Flutter', 'dart']
  ] as const) {
    const code = nativeCode(graph, frame, platform)
    if (!code) throw new Error('Missing ' + name + ' for ' + platform)
    await writeFile(join(destination, name + '.' + ext), code)
  }
}
