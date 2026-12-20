import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

import { acceptSpec, specifications, specDigest } from '@/app/editor/handoff/specification'
test('a signed-off requirement flags later edits and remains readable after removing the button and reopening', async () => {
  await initCodec()
  const editor = createEditor(),
    graph = editor.graph,
    page = graph.getPages()[0]
  const button = graph.createNode('FRAME', page.id, { name: 'Pay', width: 200 })
  editor.writeHandoff([await acceptSpec(graph, button, 'Show receipt after charge')])
  const accepted = specifications(expectDefined(graph.getNode(graph.rootId)))[0]
  expect(await specDigest(graph, button)).toBe(accepted.digest)
  graph.updateNode(button.id, { width: 220 })
  expect(await specDigest(graph, button)).not.toBe(accepted.digest)
  graph.deleteNode(button.id)
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(specifications(expectDefined(copy.getNode(copy.rootId)))).toEqual([accepted])
})
test('a requirement keeps its issue identifier and treats HTML as plain text', async () => {
  const { lines } = await import('@/app/editor/handoff/specification')
  const editor = createEditor(),
    graph = editor.graph
  const n = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Pay' })
  const body = '# Payment\n- One receipt\n<img>'
  editor.writeHandoff([await acceptSpec(graph, n, body, 'WEB-123')])
  const spec = specifications(expectDefined(graph.getNode(graph.rootId)))[0]
  expect(spec.issue).toBe('WEB-123')
  expect(lines(spec.text).map((item) => item.kind)).toEqual(['heading', 'bullet', 'text'])
  await expect(acceptSpec(graph, n, body, 'http://example.com')).rejects.toThrow()
})
