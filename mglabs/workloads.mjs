import { mkdir, writeFile } from 'node:fs/promises'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
await initCodec()
await mkdir('scratch/load79', { recursive: true })
for (const count of [1000, 10000, 20000])
  for (const links of [100, 1000]) {
    const graph = new SceneGraph(),
      page = graph.getPages()[0].id
    const first = graph.createNode('FRAME', page, { name: 'Catalog', width: 1000, height: 2000 })
    const last = graph.createNode('FRAME', page, {
      name: 'Receipt',
      status: 'ready-for-dev',
      x: 1100,
      width: 400,
      height: 500
    })
    graph.updateNode(first.id, { prototypeClick: last.id, prototypeStart: 'Order' })
    graph.updateNode(last.id, { prototypeClick: first.id })
    for (let i = 0; i < count - 2; i++) {
      graph.createNode('RECTANGLE', first.id, {
        name: 'Item ' + i,
        width: 8,
        height: 8,
        x: (i % 100) * 10,
        y: Math.floor(i / 100) * 10,
        prototypeClick: i < links - 2 ? last.id : null,
        fills: [
          { type: 'SOLID', color: { r: 0.2, g: 0.5, b: 0.8, a: 1 }, opacity: 1, visible: true }
        ]
      })
    }
    await writeFile('scratch/load79/' + count + '-' + links + '.fig', await exportFigFile(graph))
  }
