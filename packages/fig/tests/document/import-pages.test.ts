import { expect, test } from 'bun:test'

import { deflateSync } from 'fflate'

import {
  inspectFigImport,
  parseFigBuffer,
  readZipDirectory,
  writeFigArchive,
  createFigDocumentSession
} from '@open-pencil/fig'
import {
  createNodeChangesMessage,
  encodeMessage,
  getSchemaBytes,
  initCodec,
  type NodeChange
} from '@open-pencil/kiwi/fig/codec'
import { guid } from '@open-pencil/test-support/fig/guid'

async function fixture() {
  await initCodec()
  const parent = (id: number, position = '!') => ({ guid: guid(id), position })
  const records: NodeChange[] = [
    { guid: guid(1), type: 'DOCUMENT' },
    { guid: guid(2), type: 'CANVAS', name: 'Library', parentIndex: parent(1) },
    { guid: guid(3), type: 'CANVAS', name: 'Checkout', parentIndex: parent(1, 'B') },
    { guid: guid(4), type: 'SYMBOL', name: 'Old button', parentIndex: parent(2) },
    { guid: guid(4), type: 'SYMBOL', name: 'Button', parentIndex: parent(2) },
    {
      guid: guid(5),
      type: 'INSTANCE',
      name: 'Buy',
      parentIndex: parent(3),
      symbolData: { symbolID: guid(4) }
    },
    {
      guid: guid(6),
      type: 'RECTANGLE',
      name: 'Unused',
      parentIndex: parent(2, 'D'),
      fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array(20) } }]
    },
    {
      guid: guid(7),
      type: 'RECTANGLE',
      name: 'Photo',
      parentIndex: parent(3, 'E'),
      fillPaints: [{ type: 'IMAGE', image: { hash: new Uint8Array(20).fill(1) } }]
    },
    {
      guid: guid(8),
      type: 'CANVAS',
      name: 'Hidden',
      internalOnly: true,
      parentIndex: parent(1, 'Z')
    }
  ]
  return writeFigArchive({
    schemaDeflated: deflateSync(getSchemaBytes()),
    kiwiData: encodeMessage(createNodeChangesMessage(0, 0, records)),
    thumbnailPNG: new Uint8Array(),
    metaJSON: '{}',
    images: [
      { name: 'images/' + '00'.repeat(20), data: new Uint8Array(1024 * 1024) },
      { name: 'images/' + '01'.repeat(20), data: new Uint8Array([1, 2, 3]) }
    ]
  })
}

test('partial import keeps a cross-page master and never reads the excluded image', async () => {
  const bytes = await fixture()
  const unused = readZipDirectory(bytes)?.find((e) => e.name.endsWith('00'.repeat(20)))
  if (!unused) throw Error('missing image')
  const picker = await inspectFigImport({
    size: bytes.length,
    async read(start, end) {
      expect(end <= unused.localOffset || start > unused.localOffset + unused.compressedSize).toBe(
        true
      )
      return bytes.slice(start, end)
    }
  })
  if (!picker) throw Error('missing manifest')
  expect(picker.pages.map((p) => p.name)).toEqual(['Library', 'Checkout'])
  await expect(picker.select(new Set())).rejects.toThrow()
  await expect(picker.select(new Set(['1:8']))).rejects.toThrow()
  const subset = await (await picker.select(new Set(['1:3']))).arrayBuffer()
  const parsed = parseFigBuffer(subset)
  expect(parsed.nodeChanges.filter((n) => n.type === 'SYMBOL').map((n) => n.name)).toEqual([
    'Button'
  ])
  expect(parsed.images.map(([key]) => key)).toEqual(['01'.repeat(20)])
  expect(parsed.nodeChanges.some((n) => n.name === 'Unused')).toBe(false)
  const session = createFigDocumentSession(subset)
  session.loadPage('1:3')
  expect(session.graph.getPages().map((n) => n.name)).toEqual(['Checkout'])
  const instance = [...session.graph.getAllNodes()].find((n) => n.name === 'Buy')
  expect(instance?.componentId && session.graph.getNode(instance.componentId)?.name).toBe('Button')
})
