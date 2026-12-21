import { expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { pinReview, reviewRows, setReviewed } from '@/app/editor/handoff/checklist'
import { widgetForTask } from '@/app/editor/handoff/custom-widget'
import { dimensions, inspectWidget } from '@/app/editor/handoff/inspector-widget'

import { settleGraphSync, withSyncedStores } from '#tests/helpers/collab/synced-stores'
import { connectYDocs } from '#tests/helpers/yjs'

test('design and QA sign off different properties offline. A client without the widget reads both decisions, undo affects only the author', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync, disconnectYDocs, hostDoc, peerDoc }) => {
      const g = hostStore.graph
      const node = g.createNode('RECTANGLE', hostStore.state.currentPageId, {
        name: 'Checkout',
        width: 320,
        height: 48
      })
      const card = pinReview(hostStore, inspectWidget(g, node, dimensions))
      const custom = pinReview(
        hostStore,
        inspectWidget(g, node, widgetForTask('Touch target 56px'))
      )
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const [width, height] = reviewRows(g, card)
      expect(width.text).toBe('☐ width · 320px')
      expect(height.text).toBe('☐ height · 48px')
      const rule = expectDefined(
        reviewRows(peerStore.graph, custom).find((row) => row.text.includes('Minimum height'))
      )
      expect(rule.text).toBe('☐ Minimum height · FAIL')
      expectDefined(disconnectYDocs)()
      setReviewed(peerStore, custom, rule.id, true)
      setReviewed(hostStore, card, width.id, true)
      setReviewed(peerStore, card, height.id, true)
      await settleGraphSync()
      const disconnect = connectYDocs(hostDoc, peerDoc)
      try {
        await settleGraphSync()
        for (const s of [hostStore, peerStore]) {
          expect(s.graph.getNode(rule.id)?.text).toBe('☑ Minimum height · FAIL')
          expect(s.graph.getNode(width.id)?.text).toBe('☑ width · 320px')
          expect(s.graph.getNode(height.id)?.text).toBe('☑ height · 48px')
        }
        expect(() => setReviewed(hostStore, card, node.id, true)).toThrow()
        hostStore.undo.undo()
        await settleGraphSync()
        expect(peerStore.graph.getNode(width.id)?.text).toBe('☐ width · 320px')
        expect(peerStore.graph.getNode(height.id)?.text).toBe('☑ height · 48px')
        expect(node.width).toBe(320)
      } finally {
        disconnect()
      }
    },
    { bindGraphEvents: true }
  )
})
