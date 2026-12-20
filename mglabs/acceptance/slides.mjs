import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

import { toUint8Array } from 'js-base64'

import { BLACK } from '@open-pencil/core/constants'
import { renderNodesToPPTX } from '@open-pencil/core/io'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { slideRows } from '@open-pencil/scene-graph/slides'

import { editableDeck } from '@/app/editor/handoff/outline'
import { returnSlides } from '@/app/editor/handoff/return-slides'
await initCodec()
const file = process.argv[2]
if (process.argv[3]) {
  const returned = returnSlides(await readFile(file))
  assert.equal(returned.skipped, 0)
  const graph = await parseFigFile((await exportFigFile(returned.graph)).slice().buffer)
  const rows = slideRows(graph, graph.getPages()[0].id).flat()
  assert.deepEqual(
    rows.map((n) => n.slide.notes),
    ['На среду', 'Later']
  )
  const first = graph.getChildren(rows[0].id)
  const title = first.find((n) => n.text === 'Поставка')
  assert.equal(title.fontFamily, 'Inter')
  assert.equal(title.fontSize, 60)
  const photo = first.find((n) => n.fills[0]?.type === 'IMAGE')
  assert.ok(graph.images.has(photo.fills[0].imageHash))
  assert.ok(graph.getChildren(rows[1].id).some((n) => n.text === 'Orders'))
  process.stdout.write(
    'PowerPoint → .fig checked, two slides, changed title and notes, image, typeface, order OK\n'
  )
} else {
  const graph = await parseFigFile(
    (
      await editableDeck(
        ['Launch', 'Orders'].map((after, id) => ({ id: String(id), after, before: after })),
        { notes: ['Memo', 'Later'] }
      )
    ).slice().buffer
  )
  const page = graph.getPages()[0].id
  const ids = slideRows(graph, page)
    .flat()
    .map((n) => n.id)
  const image = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  )
  const hash = computeImageHash(image)
  graph.images.set(hash, image)
  graph.createNode('RECTANGLE', ids[0], {
    x: 1030,
    y: 20,
    width: 56,
    height: 54,
    fills: [
      {
        type: 'IMAGE',
        imageHash: hash,
        opacity: 1,
        visible: true,
        color: BLACK,
        imageScaleMode: 'FILL'
      }
    ]
  })
  await writeFile(file, await renderNodesToPPTX(graph, page, ids, { includeSpeakerNotes: true }), {
    flag: 'wx'
  })
}
