import { test, expect } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { inspectFigImport } from '@open-pencil/fig'

import { withFileTabs } from '#tests/helpers/collab/file-room'
import { testPath } from '#tests/helpers/paths'

test('a selected page with slots can be saved when both collaborating tabs close', async () => {
  const bytes = new Uint8Array(await Bun.file(testPath('fixtures', 'slots.fig')).arrayBuffer())
  const picker = await inspectFigImport({
    size: bytes.length,
    read: async (start, end) => bytes.slice(start, end)
  })
  if (!picker) throw new Error('Missing file manifest')
  const subset = new Uint8Array(
    await (await picker.select(new Set([picker.pages[1].sourceId]))).arrayBuffer()
  )
  await withFileTabs(subset, async (open, settle) => {
    const a = await open()
    const b = await open()
    const graph = a.store.graph
    const node = graph.getChildren(graph.getPages()[0].id)[0]
    graph.updateNode(node.id, { name: 'Saved slot' })
    await settle()
    for (const tab of [a, b]) {
      const data = await exportFigFile(tab.store.graph)
      const reopened = await parseFigFile(data.slice().buffer)
      expect(reopened.getPages().map((p) => p.name)).toEqual(['Slots fixture'])
      expect(reopened.getChildren(reopened.getPages()[0].id)[0].name).toBe('Saved slot')
    }
  })
})
