import { expect, test } from 'bun:test'

import { grantByInvitation, seedSharing } from '#cloud-tests/helpers/sharing'
import { guestAccess } from '#cloud/server/sharing/guest-access'

test('a contractor leaves two documents and a pending invitation at once without affecting a second reviewer', async () => {
  const ctx = await seedSharing()
  const db = ctx.runtime.database
  try {
    const email = 'guest@example.com',
      userId = crypto.randomUUID()
    await db
      .insertInto('user')
      .values({ id: userId, email, name: 'Contractor', emailVerified: true, image: null })
      .execute()
    const { workspaceId } = await db
      .selectFrom('document')
      .select('workspaceId')
      .where('id', '=', ctx.documentId)
      .executeTakeFirstOrThrow()
    const second = crypto.randomUUID(),
      third = crypto.randomUUID()
    await db
      .insertInto('document')
      .values(
        [second, third].map((id) => ({ id, workspaceId, name: 'Checkout', createdBy: 'owner' }))
      )
      .execute()
    await grantByInvitation(ctx, { userId, email })
    await grantByInvitation({ ...ctx, documentId: second }, { userId, email }, 'edit')
    await grantByInvitation(ctx, { userId: 'peer', email: 'peer@example.com' })
    const pending = await ctx.sharing.createInvitation('owner', third, {
      permission: 'view',
      email
    })
    const preview = await guestAccess(db, ' Guest@Example.com ')
    expect(preview.grants).toEqual([ctx.documentId, second].sort())
    expect(preview.documentInvitations).toEqual([third])
    expect(await ctx.sharing.listGrants('owner', ctx.documentId)).toHaveLength(2)
    const epochs = async () =>
      (
        await db
          .selectFrom('document')
          .select(['id', 'collaborationEpoch'])
          .where('workspaceId', '=', workspaceId)
          .orderBy('id')
          .execute()
      ).map((r) => [r.id, r.collaborationEpoch] as const)
    const before = await epochs()
    expect(await guestAccess(db, email, true)).toEqual({ ...preview, applied: true })
    expect(await ctx.sharing.listGrants('owner', ctx.documentId)).toMatchObject([
      { userId: 'peer' }
    ])
    expect(await ctx.sharing.listGrants('owner', second)).toEqual([])
    await expect(
      ctx.sharing.acceptInvitation({ userId, name: 'Contractor', email }, pending.invitation.id, {
        token: pending.token
      })
    ).rejects.toThrow()
    const after = await epochs()
    expect(after).toEqual(
      before.map(([id, epoch]) => [id, Number(epoch) + (id === third ? 0 : 1)] as const)
    )
    expect((await guestAccess(db, email, true)).grants).toEqual([])
    expect(await epochs()).toEqual(after)
  } finally {
    await ctx.runtime.close()
  }
})
