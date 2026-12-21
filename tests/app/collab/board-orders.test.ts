import { test, expect } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { cellOffers, chooseCell } from '@/app/collab/cell-recovery'

import { settleGraphSync, withSyncedStores } from '#tests/helpers/collab/synced-stores'
import { connectYDocs } from '#tests/helpers/yjs'

test('an offline buyer and warehouse clerk update different cells of the same order and undo only the buyer change', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync, disconnectYDocs, hostDoc, peerDoc }) => {
      hostStore.state.documentKind = 'board'
      const table = expectDefined(
        await hostStore.pasteText('Item\tQuantity\tStock\nShoes\t2\t=5+8', 100, 100)
      )
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const row = hostStore.graph.getChildren(table)[1]
      const [, qty, stock] = hostStore.graph.getChildren(row.id)
      expect(peerStore.graph.getNode(stock.id)?.text).toBe('=5+8')
      expectDefined(disconnectYDocs)()
      hostStore.updateNodeWithUndo(qty.id, { text: '4' }, 'Change quantity')
      peerStore.updateNodeWithUndo(stock.id, { text: '9' }, 'Recount stock')
      await settleGraphSync()
      const disconnect = connectYDocs(hostDoc, peerDoc)
      try {
        await settleGraphSync()
        const rows = () =>
          [hostStore, peerStore].map((s) => s.graph.getChildren(row.id).map((n) => n.text))
        expect(rows()).toEqual([
          ['Shoes', '4', '9'],
          ['Shoes', '4', '9']
        ])
        hostStore.undo.undo()
        await settleGraphSync()
        expect(rows()).toEqual([
          ['Shoes', '2', '9'],
          ['Shoes', '2', '9']
        ])
      } finally {
        disconnect()
      }
    },
    { bindGraphEvents: true }
  )
})
test('buyers can recover an overwritten quantity, never overwrite a later correction, and undo the choice', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync, disconnectYDocs, hostDoc, peerDoc }) => {
      hostStore.state.documentKind = 'board'
      const table = expectDefined(await hostStore.pasteText('Item\tQuantity\nShoes\t2', 100, 100))
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const row = hostStore.graph.getChildren(table)[1]
      const id = hostStore.graph.getChildren(row.id)[1].id
      expectDefined(disconnectYDocs)()
      // The headless peer has no canvas to finish asynchronous page preparation.
      // Both people are editing the visible order, not the peer's initial empty page.
      expect(peerStore.graph.pageOf(id)).toBe(hostStore.state.currentPageId)
      peerStore.state.currentPageId=hostStore.state.currentPageId
      hostStore.updateNodeWithUndo(id, { text: '4' }, 'Buyer')
      peerStore.updateNodeWithUndo(id, { text: '6' }, 'Clerk')
      await settleGraphSync()
      const stop = connectYDocs(hostDoc, peerDoc)
      try {
        await settleGraphSync()
        const stores = [hostStore, peerStore]
        expect(new Set(stores.map((s) => s.graph.getNode(id)?.text)).size).toBe(1)
        expect(stores.flatMap(cellOffers)).toHaveLength(1)
        const author = expectDefined(stores.find((s) => cellOffers(s).length))
        const other = expectDefined(stores.find((s) => s !== author))
        const [offer] = cellOffers(author)
        expect([offer.local, offer.current].sort()).toEqual(['4', '6'])
        other.updateNodeWithUndo(id, { text: '8' }, 'New order')
        await settleGraphSync()
        expect(chooseCell(author, offer, true)).toBe(false)
        const [next] = cellOffers(author)
        expect(next.current).toBe('8')
        expect(chooseCell(author, next, true)).toBe(true)
        await settleGraphSync()
        expect(stores.map((s) => s.graph.getNode(id)?.text)).toEqual([offer.local, offer.local])
        expect(cellOffers(author)).toHaveLength(0)
        author.undo.undo()
        await settleGraphSync()
        expect(stores.map((s) => s.graph.getNode(id)?.text)).toEqual(['8', '8'])
      } finally {
        stop()
      }
    },
    { bindGraphEvents: true }
  )
})

test('two speakers can edit their notes while disconnected and keep both scripts after reconnecting', async () => {
  const { createSlideGrid, createSlideRow, createSlide } =
    await import('@open-pencil/scene-graph/slides')
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync, disconnectYDocs, hostDoc, peerDoc }) => {
      hostStore.state.documentKind = 'slides'
      const g = hostStore.graph,
        grid = createSlideGrid(g, hostStore.state.currentPageId)
      const row = createSlideRow(g, grid.id)
      const first = createSlide(g, row.id),
        second = createSlide(g, row.id)
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      expectDefined(disconnectYDocs)()
      hostStore.updateNodeWithUndo(
        first.id,
        { slide: { skipped: false, notes: 'Introduction', transition: null } },
        'Speaker one'
      )
      peerStore.updateNodeWithUndo(
        second.id,
        { slide: { skipped: false, notes: 'Product demo', transition: null } },
        'Speaker two'
      )
      await settleGraphSync()
      const stop = connectYDocs(hostDoc, peerDoc)
      try {
        await settleGraphSync()
        for (const store of [hostStore, peerStore]) {
          expect(store.graph.getNode(first.id)?.slide?.notes).toBe('Introduction')
          expect(store.graph.getNode(second.id)?.slide?.notes).toBe('Product demo')
        }
      } finally {
        stop()
      }
    },
    { bindGraphEvents: true }
  )
})

test('two offline amendments to the same quantity converge to one whole number and a joint correction survives undo', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync, disconnectYDocs, hostDoc, peerDoc }) => {
      hostStore.state.documentKind = 'board'
      const table = expectDefined(
        await hostStore.pasteText('Item\tQuantity\tStock\nShoes\t2\t9', 100, 100)
      )
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const row = hostStore.graph.getChildren(table)[1]
      const [, qty] = hostStore.graph.getChildren(row.id)
      expectDefined(disconnectYDocs)()
      hostStore.updateNodeWithUndo(qty.id, { text: '14' }, 'Buyer revises order')
      peerStore.updateNodeWithUndo(qty.id, { text: '27' }, 'Clerk corrects quantity')
      await settleGraphSync()
      const disconnect = connectYDocs(peerDoc, hostDoc)
      try {
        await settleGraphSync()
        const agreed = expectDefined(hostStore.graph.getNode(qty.id)).text
        expect(['14', '27']).toContain(agreed)
        const check = (value: string) => {
          for (const store of [hostStore, peerStore])
            expect(store.graph.getChildren(row.id).map((n) => n.text)).toEqual([
              'Shoes',
              value,
              '9'
            ])
        }
        check(agreed)
        peerStore.updateNodeWithUndo(qty.id, { text: '19' }, 'Confirm stock with buyer')
        await settleGraphSync()
        check('19')
        peerStore.undo.undo()
        await settleGraphSync()
        check(agreed)
        peerStore.undo.redo()
        await settleGraphSync()
        check('19')
      } finally {
        disconnect()
      }
    },
    { bindGraphEvents: true }
  )
})

test('speakers review changes on one slide, block stale saves and keep both approved lines through undo', async () => {
  const { createSlideGrid, createSlideRow, createSlide } =
    await import('@open-pencil/scene-graph/slides')
  const { changeNotes, mergeNotes } = await import('@/app/editor/handoff/deck')
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync }) => {
      hostStore.state.documentKind = 'slides'
      const graph = hostStore.graph
      const slide = createSlide(
        graph,
        createSlideRow(graph, createSlideGrid(graph, hostStore.state.currentPageId).id).id
      )
      const base = 'Intro\nDemo\nQuestions'
      graph.updateNode(slide.id, { slide: changeNotes(slide, '', base) })
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const draft = 'Welcome\nDemo\nQuestions'
      const second = 'Intro\nDemo\nContact support'
      hostStore.updateNodeWithUndo(
        slide.id,
        { slide: changeNotes(slide, base, second) },
        'Speaker B'
      )
      await settleGraphSync()
      const peer = expectDefined(peerStore.graph.getNode(slide.id))
      expect(() => changeNotes(peer, base, draft)).toThrow()
      const reviewed = expectDefined(mergeNotes(base, draft, expectDefined(peer.slide).notes))
      expect(reviewed).toBe('Welcome\nDemo\nContact support')
      peerStore.updateNodeWithUndo(
        peer.id,
        { slide: changeNotes(peer, second, reviewed) },
        'Reconcile both edits'
      )
      await settleGraphSync()
      expect(slide.slide?.notes).toEqual(reviewed)
      peerStore.undo.undo()
      await settleGraphSync()
      expect(slide.slide?.notes).toBe(second)
    },
    { bindGraphEvents: true }
  )
})
