import { expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import {
  geometry,
  geometryOfRevision,
  reviewRoom,
  applyRoomReview,
  type Decision
} from '@/app/editor/handoff/room-merge'

import { withSyncedStores, settleGraphSync } from '#tests/helpers/collab/synced-stores'

test('two designers resolve conflicting component widths and move an offer in the room without reverting its new price', async () => {
  await withSyncedStores(
    async ({ hostStore: host, peerStore: peer, hostSync }) => {
      const g = host.graph
      const root = g.createNode('COMPONENT', host.state.currentPageId, {
        name: 'Offer',
        width: 300,
        height: 200
      })
      const left = g.createNode('FRAME', root.id, { name: 'Draft' })
      const right = g.createNode('FRAME', root.id, { name: 'Approved', x: 150 })
      const label = g.createNode('TEXT', left.id, { text: '$9', x: 4, y: 8 })
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const base = geometry(g, root)
      const version = structuredClone(base)
      expectDefined(version.get(root.id)).width = 360
      expectDefined(version.get(root.id)).height = 240
      expectDefined(version.get(label.id)).position = { parent: right.id, x: 12, y: 10 }
      expectDefined(version.get(left.id)).children = []
      expectDefined(version.get(right.id)).children = [label.id]
      peer.updateNodeWithUndo(root.id, { width: 340 }, 'Wide')
      await settleGraphSync()
      const first = reviewRoom(host, root.id, base, version)
      expect(first.changes.filter((c) => c.conflict).map((c) => c.field)).toEqual(['width'])
      expect(() => applyRoomReview(host, first, {})).toThrow('Unresolved')
      peer.updateNodeWithUndo(label.id, { text: '$12' }, 'New price')
      peer.updateNodeWithUndo(root.id, { width: 345 }, 'Wider')
      await settleGraphSync()
      expect(() =>
        applyRoomReview(host, first, { 0: 'incoming', 1: 'incoming', 2: 'incoming' })
      ).toThrow('Stale')
      const fresh = reviewRoom(host, root.id, base, version)
      const choices: Record<number, Decision> = {}
      for (const c of fresh.changes) choices[c.index] = c.conflict ? 'live' : 'incoming'
      expect(applyRoomReview(host, fresh, choices)).toBe(true)
      await settleGraphSync()
      for (const s of [host, peer]) {
        expect(s.graph.getNode(root.id)).toMatchObject({ width: 345, height: 240 })
        expect(s.graph.getNode(label.id)).toMatchObject({
          parentId: right.id,
          x: 12,
          y: 10,
          text: '$12'
        })
      }
      host.undo.undo()
      await settleGraphSync()
      for (const s of [host, peer]) {
        expect(s.graph.getNode(root.id)).toMatchObject({ width: 345, height: 200 })
        expect(s.graph.getNode(label.id)).toMatchObject({
          parentId: left.id,
          x: 4,
          y: 8,
          text: '$12'
        })
      }
    },
    { bindGraphEvents: true }
  )
})

test('an author selects two actual FIG versions and cannot merge into a locked design or after losing write access', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  await withSyncedStores(async ({ hostStore: store }) => {
    const g = store.graph
    const card = g.createNode('FRAME', store.state.currentPageId, {
      name: 'Shipping card',
      width: 320,
      height: 240
    })
    const before = await exportFigFile(g)
    g.updateNode(card.id, { width: 480 })
    const after = await exportFigFile(g)
    g.updateNode(card.id, { width: 320 })
    const signal = new AbortController().signal
    const base = await geometryOfRevision(before, card, signal)
    const branch = await geometryOfRevision(after, card, signal)
    const preview = reviewRoom(store, card.id, base, branch)
    expect(preview.changes).toMatchObject([{ field: 'width', incoming: 480 }])
    store.setReadOnly(true)
    expect(() => applyRoomReview(store, preview, { 0: 'incoming' })).toThrow()
    store.setReadOnly(false)
    g.updateNode(card.id, { locked: true })
    expect(() => reviewRoom(store, card.id, base, branch)).toThrow()
    expect(card.width).toBe(320)
  })
})

test('178 | two authors resolve a price conflict and move a button together, reject a stale replay and undo both changes', async () => {
  await withSyncedStores(
    async ({ hostStore: host, peerStore: peer, hostSync }) => {
      const g = host.graph
      const card = g.createNode('FRAME', host.state.currentPageId, { name: 'Sale' })
      const price = g.createNode('TEXT', card.id, { text: '100' })
      const buy = g.createNode('RECTANGLE', card.id, { x: 10 })
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const base = geometry(g, card)
      const incoming = structuredClone(base)
      expectDefined(incoming.get(price.id)).text = '90'
      expectDefined(incoming.get(buy.id)).position.x = 60
      peer.updateNodeWithUndo(price.id, { text: '120' }, 'New price')
      await settleGraphSync()
      const preview = reviewRoom(host, card.id, base, incoming)
      expect(preview.changes.filter((c) => c.conflict).map((c) => c.field)).toEqual(['text'])
      expect(applyRoomReview(host, preview, { 0: 'incoming', 1: 'incoming' })).toBe(true)
      await settleGraphSync()
      for (const s of [host, peer]) {
        expect(s.graph.getNode(price.id)?.text).toBe('90')
        expect(s.graph.getNode(buy.id)?.x).toBe(60)
      }
      expect(() => applyRoomReview(host, preview, { 0: 'incoming', 1: 'incoming' })).toThrow(
        'Stale'
      )
      host.undo.undo()
      await settleGraphSync()
      for (const s of [host, peer]) {
        expect(s.graph.getNode(price.id)?.text).toBe('120')
        expect(s.graph.getNode(buy.id)?.x).toBe(10)
      }
    },
    { bindGraphEvents: true }
  )
})
