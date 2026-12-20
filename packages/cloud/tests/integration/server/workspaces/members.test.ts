import { describe, expect, test } from 'bun:test'

import { contractClient, outcome } from '#cloud-tests/helpers/contract'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import { createAdminAuditService } from '#cloud/admin/audit/service'
import {
  createCloudApp,
  createBetterAuthAdapter,
  INVITATION_BUDGET,
  parseCloudServerConfig,
  type CloudActor
} from '#cloud/server'
import * as v from 'valibot'

import { expectDefined } from '@open-pencil/test-support/assert'

const config = parseCloudServerConfig({
  deployment: 'self-hosted',
  publicURL: 'https://cloud.example.com',
  trustedOrigins: ['https://app.example.com'],
  databaseURL: 'postgresql://test:test@localhost/test',
  authSecret: 'integration-test-secret-at-least-32-characters',
  s3Endpoint: 'http://localhost:9000',
  s3Region: 'us-east-1',
  s3Bucket: 'openpencil',
  s3AccessKeyId: 'openpencil',
  s3SecretAccessKey: 'openpencil-secret'
})

const people = {
  alice: { userId: crypto.randomUUID(), email: 'alice@example.com', name: 'Alice' },
  bob: { userId: crypto.randomUUID(), email: 'bob@example.com', name: 'Bob' },
  carol: { userId: crypto.randomUUID(), email: 'carol@example.com', name: 'Carol' }
} satisfies Record<string, CloudActor>

async function testApp() {
  const runtime = await createCloudTestDatabase()
  await runtime.database
    .insertInto('user')
    .values(
      Object.values(people).map((person) => ({
        id: person.userId,
        name: person.name,
        email: person.email,
        emailVerified: true,
        image: null
      }))
    )
    .execute()
  let actor: CloudActor = people.alice
  const app = createCloudApp({
    config,
    database: runtime.database,
    auth: createBetterAuthAdapter(config, runtime.database),
    objects: createMemoryObjectStore().store,
    resolveSession: async () => actor
  })
  return {
    runtime,
    /** The contract's client, acting as `person`. */
    as(person: CloudActor) {
      actor = person
      return contractClient(app, { Origin: config.publicURL })
    }
  }
}

const invitationsByWhomSchema = v.object({
  invitations: v.array(
    v.object({
      id: v.string(),
      invitedBy: v.object({ id: v.string(), name: v.nullable(v.string()) })
    })
  )
})

describe('workspace members', () => {
  test('invites by email, joins through the invitation link, and keeps an administrator', async () => {
    const { runtime, as } = await testApp()
    try {
      const created = await as(people.alice).workspaces.create({ body: { name: 'Studio' } })
      const workspaceId = created.workspace.id
      expect(created.workspace.role).toBe('admin')

      const invited = await as(people.alice).workspaces.invite({
        params: { workspaceId },
        body: { email: ' Bob@Example.com ', role: 'editor' }
      })
      expect(invited.invitation).toMatchObject({ email: 'bob@example.com', role: 'editor' })
      const link = new URL(invited.acceptanceURL)
      expect(link.origin).toBe('https://cloud.example.com')
      expect(link.pathname).toBe(`/invitations/${invited.invitation.id}`)
      const token = link.hash.slice(1)

      const listed = await as(people.alice).workspaces.members({ params: { workspaceId } })
      expect(listed.members.map((member) => member.email)).toEqual(['alice@example.com'])
      expect(listed.invitations.map((invitation) => invitation.email)).toEqual(['bob@example.com'])

      expect(
        await as(people.bob).publicSharing.previewInvitation({
          params: { invitationId: invited.invitation.id },
          body: { token }
        })
      ).toMatchObject({
        invitation: {
          kind: 'workspace',
          workspaceName: 'Studio',
          role: 'editor',
          inviterName: 'Alice'
        }
      })

      expect(
        await outcome(
          as(people.carol).sharing.acceptInvitation({
            params: { invitationId: invited.invitation.id },
            body: { token }
          })
        )
      ).toMatchObject({ status: 404 })

      expect(
        await as(people.bob).sharing.acceptInvitation({
          params: { invitationId: invited.invitation.id },
          body: { token }
        })
      ).toEqual({
        accepted: { kind: 'workspace', workspaceId, role: 'editor' }
      })
      const bobsWorkspaces = await as(people.bob).workspaces.list()
      // A member who joined doesn't own it, so the editor sends them to the owner for credits.
      expect(bobsWorkspaces.workspaces).toContainEqual(
        expect.objectContaining({ id: workspaceId, owner: false })
      )

      // Members other than administrators see who is in, not who is invited.
      const asMember = await as(people.bob).workspaces.members({ params: { workspaceId } })
      expect(asMember.members.map((member) => member.email)).toEqual([
        'alice@example.com',
        'bob@example.com'
      ])
      expect(asMember.invitations).toEqual([])
      expect(
        await outcome(
          as(people.bob).workspaces.invite({
            params: { workspaceId },
            body: { email: 'carol@example.com', role: 'viewer' }
          })
        )
      ).toMatchObject({ status: 403 })

      const alice = { workspaceId, userId: people.alice.userId }
      expect(
        await outcome(
          as(people.alice).workspaces.updateMember({ params: alice, body: { role: 'editor' } })
        )
      ).toMatchObject({ status: 409 })
      expect(
        await outcome(as(people.alice).workspaces.removeMember({ params: alice }))
      ).toMatchObject({ status: 409 })

      expect(
        await outcome(
          as(people.bob).workspaces.removeMember({
            params: { workspaceId, userId: people.bob.userId }
          })
        )
      ).toBe('ok')
      expect(
        await outcome(as(people.bob).workspaces.members({ params: { workspaceId } }))
      ).toMatchObject({ status: 404 })
    } finally {
      await runtime.close()
    }
  })

  test('answers 429 past the recipient’s daily budget, which deleting the workspace keeps', async () => {
    const { runtime, as } = await testApp()
    try {
      const create = async (name: string) =>
        (await as(people.alice).workspaces.create({ body: { name } })).workspace.id
      const invite = (workspaceId: string) =>
        outcome(
          as(people.alice).workspaces.invite({
            params: { workspaceId },
            body: { email: 'target@example.com', role: 'viewer' }
          })
        )
      const first = await create('First')
      for (let sent = 0; sent < INVITATION_BUDGET.perRecipient; sent++) {
        expect(await invite(first)).toBe('ok')
      }
      expect(await invite(first)).toEqual({ status: 429, code: 'rate_limited' })

      expect(
        await outcome(as(people.alice).workspaces.remove({ params: { workspaceId: first } }))
      ).toBe('ok')
      expect(await invite(await create('Second'))).toMatchObject({ status: 429 })
    } finally {
      await runtime.close()
    }
  })

  test('passes the workspace to the longest-standing other admin when its owner goes', async () => {
    const { runtime, as } = await testApp()
    try {
      const created = await as(people.alice).workspaces.create({ body: { name: 'Studio' } })
      const workspaceId = created.workspace.id
      await runtime.database
        .insertInto('workspaceMember')
        .values([
          {
            workspaceId,
            userId: people.carol.userId,
            role: 'admin',
            createdAt: new Date('2026-02-01T00:00:00Z')
          },
          {
            workspaceId,
            userId: people.bob.userId,
            role: 'admin',
            createdAt: new Date('2026-01-01T00:00:00Z')
          }
        ])
        .execute()
      const owner = async () =>
        (
          await runtime.database
            .selectFrom('workspace')
            .select('ownerId')
            .where('id', '=', workspaceId)
            .executeTakeFirstOrThrow()
        ).ownerId
      expect(await owner()).toBe(people.alice.userId)

      await as(people.alice).workspaces.removeMember({
        params: { workspaceId, userId: people.alice.userId }
      })
      expect(await owner()).toBe(people.bob.userId)

      await as(people.carol).workspaces.updateMember({
        params: { workspaceId, userId: people.bob.userId },
        body: { role: 'editor' }
      })
      expect(await owner()).toBe(people.carol.userId)
    } finally {
      await runtime.close()
    }
  })

  test('replaces an earlier invitation to the same address and lets an administrator withdraw it', async () => {
    const { runtime, as } = await testApp()
    try {
      const created = await as(people.alice).workspaces.create({ body: { name: 'Studio' } })
      const workspaceId = created.workspace.id
      const invite = (role: 'viewer' | 'editor') =>
        as(people.alice).workspaces.invite({
          params: { workspaceId },
          body: { email: 'bob@example.com', role }
        })
      const first = await invite('viewer')
      const second = await invite('editor')

      expect(
        await outcome(
          as(people.bob).sharing.acceptInvitation({
            params: { invitationId: first.invitation.id },
            body: { token: new URL(first.acceptanceURL).hash.slice(1) }
          })
        )
      ).toMatchObject({ status: 404 })

      await as(people.alice).workspaces.revokeInvitation({
        params: { workspaceId, invitationId: second.invitation.id }
      })
      const listed = await as(people.alice).workspaces.members({ params: { workspaceId } })
      expect(listed.invitations).toEqual([])
    } finally {
      await runtime.close()
    }
  })
  test('resends a waiting invitation under a new link and names who sent it', async () => {
    const { runtime, as } = await testApp()
    try {
      const created = await as(people.alice).workspaces.create({ body: { name: 'Studio' } })
      const workspaceId = created.workspace.id
      const first = await as(people.alice).workspaces.invite({
        params: { workspaceId },
        body: { email: 'bob@example.com', role: 'viewer' }
      })
      const resent = await as(people.alice).workspaces.resendInvitation({
        params: { workspaceId, invitationId: first.invitation.id }
      })
      expect(resent.invitation).toMatchObject({ email: 'bob@example.com', role: 'viewer' })
      expect(resent.invitation.id).not.toBe(first.invitation.id)
      const listed = v.parse(
        invitationsByWhomSchema,
        await as(people.alice).workspaces.members({ params: { workspaceId } })
      )
      expect(listed.invitations).toEqual([
        { id: resent.invitation.id, invitedBy: { id: people.alice.userId, name: 'Alice' } }
      ])

      expect(
        await outcome(
          as(people.bob).sharing.acceptInvitation({
            params: { invitationId: first.invitation.id },
            body: { token: new URL(first.acceptanceURL).hash.slice(1) }
          })
        )
      ).toMatchObject({ status: 404 })
      expect(
        await outcome(
          as(people.bob).sharing.acceptInvitation({
            params: { invitationId: resent.invitation.id },
            body: { token: new URL(resent.acceptanceURL).hash.slice(1) }
          })
        )
      ).toBe('ok')

      expect(
        await outcome(
          as(people.alice).workspaces.resendInvitation({
            params: { workspaceId, invitationId: resent.invitation.id }
          })
        )
      ).toMatchObject({ status: 404 })
      expect(
        await outcome(
          as(people.bob).workspaces.resendInvitation({
            params: { workspaceId, invitationId: first.invitation.id }
          })
        )
      ).toMatchObject({ status: 403 })
    } finally {
      await runtime.close()
    }
  })
  test('deletes a workspace only once it holds no documents', async () => {
    const { runtime, as } = await testApp()
    try {
      const created = await as(people.alice).workspaces.create({ body: { name: 'Studio' } })
      const workspaceId = created.workspace.id
      const documentId = crypto.randomUUID()
      await runtime.database
        .insertInto('document')
        .values({ id: documentId, workspaceId, name: 'Poster', createdBy: people.alice.userId })
        .execute()
      const remove = () => outcome(as(people.alice).workspaces.remove({ params: { workspaceId } }))

      expect(await remove()).toEqual({ status: 409, code: 'not_empty' })

      await runtime.database
        .updateTable('document')
        .set({ deletedAt: new Date() })
        .where('id', '=', documentId)
        .execute()
      expect(await remove()).toMatchObject({ code: 'cleanup_pending' })

      await runtime.database.deleteFrom('document').where('id', '=', documentId).execute()
      expect(
        await outcome(as(people.bob).workspaces.remove({ params: { workspaceId } }))
      ).toMatchObject({ status: 404 })
      expect(await remove()).toBe('ok')
      expect(
        await outcome(as(people.alice).workspaces.get({ params: { workspaceId } }))
      ).toMatchObject({ status: 404 })
    } finally {
      await runtime.close()
    }
  })
})

test('removing a colleague revokes their old direct file permissions only inside the affected team', async () => {
  const { runtime, as } = await testApp()
  try {
    const db = runtime.database
    const ids = []
    for (const name of ['Marketing', 'Product']) {
      const { workspace } = await as(people.alice).workspaces.create({ body: { name } })
      const workspaceId = workspace.id
      const { document } = await as(people.alice).documents.create({
        params: { workspaceId },
        body: { name: 'Private campaign' }
      })
      await db
        .insertInto('documentGrant')
        .values({
          id: crypto.randomUUID(),
          documentId: document.id,
          userId: people.bob.userId,
          permission: 'edit',
          createdBy: people.alice.userId,
          createdAt: new Date(),
          updatedAt: new Date(),
          revokedAt: null
        })
        .execute()
      await db
        .insertInto('workspaceMember')
        .values({ workspaceId, userId: people.bob.userId, role: 'editor' })
        .execute()
      ids.push({ workspaceId, documentId: document.id })
    }
    const first = expectDefined(ids[0]),
      second = expectDefined(ids[1])
    await as(people.alice).workspaces.removeMember({
      params: { workspaceId: first.workspaceId, userId: people.bob.userId }
    })
    const grants = await db
      .selectFrom('documentGrant')
      .select('documentId')
      .where('userId', '=', people.bob.userId)
      .where('revokedAt', 'is', null)
      .execute()
    expect(grants).toEqual([{ documentId: second.documentId }])
  } finally {
    await runtime.close()
  }
})

test('the owner chooses a successor without losing access, handing off all files exactly once', async () => {
  const { as, runtime } = await testApp()
  const { alice, bob, carol } = people
  try {
    const { workspace } = await as(alice).workspaces.create({ body: { name: 'Editorial' } })
    const workspaceId = workspace.id
    const { document } = await as(alice).documents.create({
      params: { workspaceId },
      body: { name: 'Press release' }
    })
    await runtime.database
      .insertInto('workspaceMember')
      .values([
        { workspaceId, userId: bob.userId, role: 'admin' },
        { workspaceId, userId: carol.userId, role: 'viewer' }
      ])
      .execute()
    const give = (person: CloudActor, to: CloudActor) =>
      outcome(as(person).workspaces.transfer({ params: { workspaceId, userId: to.userId } }))
    expect(await give(bob, alice)).toMatchObject({ status: 403 })
    expect(await give(alice, carol)).toMatchObject({ status: 403 })
    expect(await give(alice, alice)).toMatchObject({ status: 403 })
    await as(alice).workspaces.updateMember({
      params: { workspaceId, userId: carol.userId },
      body: { role: 'admin' }
    })
    expect(await give(alice, carol)).toBe('ok')
    expect(await give(alice, bob)).toMatchObject({ status: 403 })
    const events = await createAdminAuditService(runtime.database).list({
      search: 'carol@example.com',
      filter: 'accounts'
    })
    expect(events.total).toBe(2)
    expect(events.events).toContainEqual(
      expect.objectContaining({
        action: 'workspace.owner-transferred',
        metadata: { workspaceId, from: alice.userId, to: carol.userId }
      })
    )
    expect(events.events).toContainEqual(
      expect.objectContaining({
        action: 'workspace.role-changed',
        metadata: { workspaceId, from: 'viewer', to: 'admin' }
      })
    )
    for (const person of [alice, carol]) {
      const result = await as(person).workspaces.get({ params: { workspaceId } })
      expect(result.workspace).toMatchObject({ owner: person === carol, role: 'admin' })
      const access = await as(person).documents.access({ params: { documentId: document.id } })
      expect(access).toBeDefined()
    }
  } finally {
    await runtime.close()
  }
})

test('handover before departure transfers only selected workspaces, including their designs, or none', async () => {
  const { as, runtime } = await testApp()
  const { alice, carol } = people
  try {
    const account = as(alice)
    const workspaces: { workspaceId: string; documentId: string }[] = []
    for (const name of ['Design', 'Marketing', 'Private']) {
      const { workspace } = await account.workspaces.create({ body: { name } })
      const { document } = await account.documents.create({
        params: { workspaceId: workspace.id },
        body: { name: 'Design draft' }
      })
      workspaces.push({ workspaceId: workspace.id, documentId: document.id })
    }
    const sorted = workspaces.toSorted((a, b) => (a.workspaceId < b.workspaceId ? -1 : 1))
    const first = expectDefined(sorted[0]),
      second = expectDefined(sorted[1]),
      privateSpace = expectDefined(sorted[2])
    const db = runtime.database
    await db
      .insertInto('workspaceMember')
      .values(
        [first, second].map(({ workspaceId }) => ({
          workspaceId,
          userId: carol.userId,
          role: workspaceId === first.workspaceId ? ('admin' as const) : ('viewer' as const)
        }))
      )
      .execute()
    const give = () =>
      outcome(
        account.workspaces.transferMany({
          params: { workspaceId: first.workspaceId, userId: carol.userId },
          body: { additional: [second.workspaceId] }
        })
      )
    const owners = async () =>
      await Promise.all(
        workspaces.map(
          async ({ workspaceId }) =>
            (await account.workspaces.get({ params: { workspaceId } })).workspace.owner
        )
      )
    expect(await give()).toMatchObject({ status: 403 })
    expect(await owners()).toEqual([true, true, true])
    await account.workspaces.updateMember({
      params: { workspaceId: second.workspaceId, userId: carol.userId },
      body: { role: 'admin' }
    })
    expect(await give()).toBe('ok')
    expect(await owners()).toEqual(workspaces.map((w) => w === privateSpace))
    for (const { workspaceId, documentId } of [first, second]) {
      expect((await as(carol).workspaces.get({ params: { workspaceId } })).workspace.owner).toBe(
        true
      )
      expect(await as(carol).documents.access({ params: { documentId } })).toBeDefined()
    }
    expect(await give()).toMatchObject({ status: 403 })
    const entries = await db
      .selectFrom('adminAuditEvent')
      .select('id')
      .where('action', '=', 'workspace.owner-transferred')
      .execute()
    expect(entries).toHaveLength(2)
  } finally {
    await runtime.close()
  }
})

test('a studio administrator sees both teams, changes one role and cannot enumerate or change another studio', async () => {
  const { as, runtime } = await testApp()
  try {
    const account = () => as(people.alice).workspaces
    const existing = (await account().list()).workspaces
      .filter((w) => w.role === 'admin')
      .map((w) => w.id)
    const other = () => as(people.carol).workspaces
    const ids = []
    for (const name of ['Design', 'Delivery'])
      ids.push((await account().create({ body: { name } })).workspace.id)
    const privateId = (await other().create({ body: { name: 'Neighbour' } })).workspace.id
    const userId = people.bob.userId
    await runtime.database
      .insertInto('workspaceMember')
      .values(
        [...ids, privateId].map((workspaceId) => ({ workspaceId, userId, role: 'viewer' as const }))
      )
      .execute()
    const visible = (await account().list()).workspaces.filter((w) => w.role === 'admin')
    expect(visible.map((w) => w.id).sort()).toEqual([...existing, ...ids].sort())
    const promote = (workspaceId: string) =>
      account().updateMember({ params: { workspaceId, userId }, body: { role: 'editor' } })
    await promote(expectDefined(ids[0]))
    expect(await outcome(account().members({ params: { workspaceId: privateId } }))).toMatchObject({
      status: 404
    })
    expect(await outcome(promote(privateId))).toMatchObject({ status: 404 })
    const roles = (await as(people.bob).workspaces.list()).workspaces
    expect([...ids, privateId].map((id) => roles.find((w) => w.id === id)?.role)).toEqual([
      'editor',
      'viewer',
      'viewer'
    ])
  } finally {
    await runtime.close()
  }
})
