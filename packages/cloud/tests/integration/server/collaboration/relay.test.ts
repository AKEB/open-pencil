import { describe, expect, test } from 'bun:test'

import { seed, authSecret, relayURL } from '#cloud-tests/helpers/capacity'
import { connectTestClient, until } from '#cloud-tests/helpers/relay'
import { grantByInvitation } from '#cloud-tests/helpers/sharing'
import {
  CLOUD_FEATURE_KEYS,
  createDefaultCloudPolicy,
  createCollaborationTicketService,
  createDocumentSharingService
} from '#cloud/server'
import { guestAccess } from '#cloud/server/sharing/guest-access'
import * as Y from 'yjs'

import {
  COLLAB_ACTIONS,
  decodeRoomUpdate,
  MAX_COLLAB_MESSAGE_BYTES,
  RELAY_SERVER_PEER
} from '@open-pencil/collab'
import { expectDefined } from '@open-pencil/test-support/assert'

describe('collaboration relay with issued tickets', () => {
  test('admits ticket holders and keeps the room in PostgreSQL across relay restarts', async () => {
    const context = await seed()
    try {
      const owner = { userId: 'owner', name: 'Owner', email: 'owner@example.com' }
      const ticket = await context.tickets.issueUserTicket(owner, context.documentId)
      expect(ticket).toMatchObject({
        provider: 'relay',
        serverURL: `${relayURL}?document=${context.documentId}`,
        serverEnforcedWrites: true,
        // Editors ping only a relay its tickets say answers; this one does.
        relayHeartbeat: true
      })

      const first = context.relay()
      const editor = connectTestClient((socket) => first.connect(socket))
      editor.send({ type: 'auth', token: ticket.token })
      await until(() => editor.peerId() !== undefined)
      const document = new Y.Doc()
      document.getText('t').insert(0, 'saved')
      editor.send({
        type: 'message',
        namespace: COLLAB_ACTIONS.yjsUpdate,
        target: null,
        payload: Y.encodeStateAsUpdateV2(document)
      })
      editor.connection.closed()
      await first.close()

      const stored = await context.store.load({ documentId: context.documentId, roomEpoch: 0 })
      // A closing room leaves one snapshot and no log.
      expect(stored.snapshot).not.toBeNull()
      expect(stored.updates).toEqual([])

      const second = context.relay()
      const viewerTicket = await context.tickets.issueUserTicket(
        { userId: 'viewer', name: 'Viewer', email: 'viewer@example.com' },
        context.documentId
      )
      const viewer = connectTestClient((socket) => second.connect(socket))
      viewer.send({ type: 'auth', token: viewerTicket.token })
      await until(() => viewer.peerId() !== undefined)
      viewer.send({
        type: 'message',
        namespace: COLLAB_ACTIONS.syncStep1,
        target: RELAY_SERVER_PEER,
        payload: Y.encodeStateVector(new Y.Doc())
      })
      await until(() => viewer.messages(COLLAB_ACTIONS.syncReply).length > 0)
      const restored = new Y.Doc()
      const reply = decodeRoomUpdate(
        viewer.messages(COLLAB_ACTIONS.syncReply)[0]?.payload ?? new Uint8Array(),
        { limit: MAX_COLLAB_MESSAGE_BYTES, compressed: true }
      )
      if (reply) Y.applyUpdateV2(restored, reply)
      expect(restored.getText('t').toString()).toBe('saved')
      await second.close()
    } finally {
      await context.runtime.close()
    }
  })

  test('issues peer-to-peer tickets the relay refuses when no relay is configured', async () => {
    const context = await seed()
    try {
      const tickets = createCollaborationTicketService({
        database: context.runtime.database,
        sharing: createDocumentSharingService(context.runtime.database),
        authSecret
      })
      const ticket = await tickets.issueUserTicket(
        { userId: 'owner', name: 'Owner', email: 'owner@example.com' },
        context.documentId
      )
      expect(ticket).toMatchObject({ provider: 'trystero', serverEnforcedWrites: false })
      const relay = context.relay()
      const client = connectTestClient((socket) => relay.connect(socket))
      client.send({ type: 'auth', token: ticket.token })
      await until(() => client.closed !== null)
      expect(client.closed?.code).toBe(4401)
    } finally {
      await context.runtime.close()
    }
  })
})

test('removing an editor from a workspace ends only that editor’s access to an open document', async () => {
  const context = await seed()
  const relay = context.relay()
  const db = context.runtime.database
  const owner = { userId: 'owner', email: 'owner@example.com', name: 'Owner' }
  const editor = { userId: 'viewer', email: 'viewer@example.com', name: 'Editor' }
  try {
    const membership = () =>
      db
        .updateTable('workspaceMember')
        .where('workspaceId', '=', context.workspaceId)
        .where('userId', '=', editor.userId)
    await membership().set({ role: 'editor' }).execute()
    const author = connectTestClient((socket) => relay.connect(socket))
    const colleague = connectTestClient((socket) => relay.connect(socket))
    const ticket = await context.tickets.issueUserTicket(editor, context.documentId)
    expect(ticket.permission).toBe('edit')
    author.send({ type: 'auth', token: ticket.token })
    colleague.send({
      type: 'auth',
      token: (await context.tickets.issueUserTicket(owner, context.documentId)).token
    })
    await until(() => !!author.peerId() && !!colleague.peerId())
    await db
      .deleteFrom('workspaceMember')
      .where('workspaceId', '=', context.workspaceId)
      .where('userId', '=', editor.userId)
      .execute()
    await relay.recheckAccess()
    expect(author.closed).not.toBeNull()
    expect(colleague.closed).toBeNull()
    await expect(context.tickets.issueUserTicket(editor, context.documentId)).rejects.toThrow()
    const reconnect = connectTestClient((socket) => relay.connect(socket))
    reconnect.send({ type: 'auth', token: ticket.token })
    await until(() => reconnect.closed !== null)
    expect(reconnect.peerId()).toBeUndefined()
    expect((await context.tickets.issueUserTicket(owner, context.documentId)).permission).toBe(
      'edit'
    )
  } finally {
    await relay.close()
    await context.runtime.close()
  }
})

test('revoking a document link closes its connected guest and the owner can keep editing', async () => {
  const { runtime, documentId, tickets, relay } = await seed()
  const hub = relay()
  try {
    const sharing = createDocumentSharingService(runtime.database)
    const link = await sharing.createShare('owner', documentId, { permission: 'view' })
    const guestTicket = await tickets.issueShareTicket(link.share.id, {
      secret: link.secret,
      guestName: 'Reviewer',
      guestId: 'guest-reviewer-76'
    })
    const guest = connectTestClient((socket) => hub.connect(socket))
    guest.send({ type: 'auth', token: guestTicket.token })
    await until(() => !!guest.peerId())
    await hub.recheckAccess()
    expect(guest.closed).toBeNull()
    await sharing.revokeShare('owner', documentId, link.share.id)
    await hub.recheckAccess()
    expect(guest.closed).not.toBeNull()
    const author = await tickets.issueUserTicket(
      { userId: 'owner', name: 'Owner', email: 'owner@example.com' },
      documentId
    )
    expect(author.permission).toBe('edit')
  } finally {
    await hub.close()
    await runtime.close()
  }
})

test('disabling public links disconnects an open review and rejects its ticket without closing the workspace', async () => {
  const { runtime, documentId, tickets, relay } = await seed()
  const policy = createDefaultCloudPolicy()
  let allowed = true
  const evaluate = policy.boolean.bind(policy)
  policy.boolean = (key, fallback, context) =>
    key === CLOUD_FEATURE_KEYS.links ? Promise.resolve(allowed) : evaluate(key, fallback, context)
  const hub = relay(policy)
  try {
    const sharing = createDocumentSharingService(runtime.database)
    const link = await sharing.createShare('owner', documentId, { permission: 'view' })
    const review = await tickets.issueShareTicket(link.share.id, {
      secret: link.secret,
      guestName: 'Guest',
      guestId: 'guest-reviewer-96'
    })
    const author = await tickets.issueUserTicket(
      { userId: 'owner', name: 'Owner', email: 'owner@example.com' },
      documentId
    )
    function join(token: string) {
      const client = connectTestClient((socket) => hub.connect(socket))
      client.send({ type: 'auth', token })
      return client
    }
    const guest = join(review.token),
      owner = join(author.token)
    await until(() => !!guest.peerId() && !!owner.peerId())
    allowed = false
    await hub.recheckAccess()
    expect(guest.closed).not.toBeNull()
    const replay = join(review.token)
    await until(() => !!replay.closed)
    expect(replay.peerId()).toBeFalsy()
    expect(owner.closed).toBeNull()
  } finally {
    await hub.close()
    await runtime.close()
  }
})

test('one offboarding command removes both contractor tabs but not the other reviewer', async () => {
  const { runtime, workspaceId, documentId, tickets, relay } = await seed()
  const hub = relay()
  try {
    const db = runtime.database
    const other = crypto.randomUUID()
    await db
      .insertInto('document')
      .values({ id: other, workspaceId, name: 'Partner', createdBy: 'owner' })
      .execute()
    const contractor = { userId: crypto.randomUUID(), name: 'Guest', email: 'guest@example.com' }
    const peer = { userId: crypto.randomUUID(), name: 'Peer', email: 'peer@example.com' }
    await db
      .insertInto('user')
      .values(
        [contractor, peer].map(({ userId, name, email }) => ({
          id: userId,
          name,
          email,
          emailVerified: true
        }))
      )
      .execute()
    const sharing = createDocumentSharingService(db)
    const join = async (id: typeof documentId, who: typeof contractor) => {
      await grantByInvitation({ runtime, sharing, documentId: id }, who)
      const ticket = await tickets.issueUserTicket(who, id)
      const tab = connectTestClient((socket) => hub.connect(socket))
      tab.send({ type: 'auth', token: ticket.token })
      await until(() => !!tab.peerId())
      return { tab, ticket }
    }
    const first = await join(documentId, contractor)
    const second = await join(other, contractor)
    const unaffected = await join(documentId, peer)
    expect((await guestAccess(db, contractor.email, true)).grants).toEqual(
      [documentId, other].sort()
    )
    await hub.recheckAccess()
    for (const { tab, ticket } of [first, second]) {
      expect(tab.closed).not.toBeNull()
      const replay = connectTestClient((socket) => hub.connect(socket))
      replay.send({ type: 'auth', token: ticket.token })
      await until(() => !!replay.closed)
      expect(replay.peerId()).toBeFalsy()
    }
    expect(unaffected.tab.closed).toBeNull()
  } finally {
    await hub.close()
    await runtime.close()
  }
})

test('a temporary workshop permits editing only this board, ends early and also expires on its own', async () => {
  const { runtime, documentId, workspaceId, relay, tickets } = await seed()
  const hub = relay()
  try {
    const db = runtime.database,
      sharing = createDocumentSharingService(db)
    const sibling = crypto.randomUUID()
    await db
      .insertInto('document')
      .values({ id: sibling, workspaceId, name: 'Private board', createdBy: 'owner' })
      .execute()
    const privateLink = await sharing.createShare('owner', sibling, { permission: 'view' })
    for (const early of [true, false]) {
      const link = await sharing.createShare('owner', documentId, {
        permission: 'edit',
        expiresAt: new Date(Date.now() + 3600000).toISOString()
      })
      const input = { secret: link.secret, guestName: 'Guest', guestId: 'guest-reviewer-97' }
      await expect(tickets.issueShareTicket(privateLink.share.id, input)).rejects.toThrow()
      const ticket = await tickets.issueShareTicket(link.share.id, input)
      expect(ticket.permission).toBe('edit')
      const tab = connectTestClient((socket) => hub.connect(socket))
      tab.send({ type: 'auth', token: ticket.token })
      await until(() => !!tab.peerId())
      if (early) await sharing.revokeShare('owner', documentId, link.share.id)
      else
        await db
          .updateTable('documentShare')
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where('id', '=', link.share.id)
          .execute()
      await hub.recheckAccess()
      expect(tab.closed).not.toBeNull()
      await expect(tickets.issueShareTicket(link.share.id, input)).rejects.toThrow()
      const replay = connectTestClient((socket) => hub.connect(socket))
      replay.send({ type: 'auth', token: ticket.token })
      await until(() => !!replay.closed)
      expect(replay.peerId()).toBeFalsy()
    }
  } finally {
    await hub.close()
    await runtime.close()
  }
})

test('a configured self-hosted room seats 250 concurrent reviewers, refuses one extra and reuses a vacant seat', async () => {
  const { runtime, documentId, workspaceId, relay, tickets } = await seed()
  const hub = relay(createDefaultCloudPolicy(), 250)
  try {
    const people = Array.from({ length: 251 }, (_, i) => ({
      userId: 'reviewer-' + i,
      name: 'Reviewer ' + i,
      email: 'user' + i + '@example.org'
    }))
    await runtime.database
      .insertInto('workspaceMember')
      .values(people.map(({ userId }) => ({ workspaceId, userId, role: 'viewer' as const })))
      .execute()
    async function enter(i: number) {
      const ticket = await tickets.issueUserTicket(expectDefined(people[i]), documentId)
      expect(ticket.permission).toBe('view')
      const tab = connectTestClient((socket) => hub.connect(socket))
      tab.send({ type: 'auth', token: ticket.token })
      return tab
    }
    const tabs = []
    for (let i = 0; i < 250; i += 10) {
      const next = await Promise.all(Array.from({ length: 10 }, (_, j) => enter(i + j)))
      await until(() => next.every((tab) => !!tab.peerId()), 3000)
      for (const tab of next) tabs.push(tab)
    }
    expect(new Set(tabs.map((t) => t.peerId())).size).toBe(250)
    expect(tabs.every((t) => !t.closed)).toBe(true)
    const extra = await enter(250)
    await until(() => !!extra.closed)
    expect(extra.closed?.reason).toContain('full')
    expectDefined(tabs[0]).connection.closed()
    const replacement = await enter(250)
    await until(() => !!replacement.peerId())
    await hub.recheckAccess()
    expect(replacement.closed).toBeNull()
    expect(tabs.slice(1).every((t) => !t.closed)).toBe(true)
  } finally {
    await hub.close()
    await runtime.close()
  }
}, 60000)

test('replacing a password ends an active reviewer session and rejects a captured pre-change room ticket', async () => {
  const { runtime, documentId, tickets, relay } = await seed()
  const hub = relay()
  try {
    const sharing = createDocumentSharingService(runtime.database)
    const password = 'July campaign password'
    const { share, secret } = await sharing.createShare('owner', documentId, {
      permission: 'view',
      password
    })
    const pass = (await sharing.resolveShare(share.id, { secret, password })).accessSecret
    if (!pass) throw new Error('Unlock failed')
    const ticket = await tickets.issueShareTicket(share.id, { secret: pass })
    const join = () => {
      const guest = connectTestClient((socket) => hub.connect(socket))
      guest.send({ type: 'auth', token: ticket.token })
      return guest
    }
    const author = connectTestClient((socket) => hub.connect(socket))
    author.send({
      type: 'auth',
      token: (
        await tickets.issueUserTicket(
          { userId: 'owner', name: 'Owner', email: 'owner@example.com' },
          documentId
        )
      ).token
    })
    await until(() => !!author.peerId())
    const guest = join()
    await until(() => !!guest.peerId())
    await sharing.updateShare('owner', documentId, share.id, {
      password: 'August campaign password'
    })
    await hub.recheckAccess()
    await until(() => !!guest.closed)
    expect(author.closed).toBeNull()
    const replay = join()
    await until(() => !!replay.closed)
    expect(replay.peerId()).toBeFalsy()
    await expect(tickets.issueShareTicket(share.id, { secret: pass })).rejects.toThrow()
  } finally {
    await hub.close()
    await runtime.close()
  }
})
