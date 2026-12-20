import { expect, test } from 'bun:test'

import { CLOUD_FEATURE_KEYS, seedSharing, sharingWithPolicy } from '#cloud-tests/helpers/sharing'
import { createDocumentSharingService, DocumentForbiddenError } from '#cloud/server'
const first = 'Orchid River 143'
const next = 'Purple Rose 257'
test('a design owner requires passwords, upgrades an old link, rotates the password and immediately revokes every old reader', async () => {
  const ctx = await seedSharing()
  const { documentId, sharing } = ctx
  try {
    const { share, secret } = await sharing.createShare('owner', documentId, { permission: 'view' })
    const company = sharingWithPolicy(ctx, {
      [CLOUD_FEATURE_KEYS.links]: true,
      [CLOUD_FEATURE_KEYS.guestView]: true,
      'cloud.sharing.require-password': true
    })
    const change = (password?: string) =>
      company.updateShare('owner', documentId, share.id, { permission: 'view', password })
    await expect(company.createShare('owner', documentId, { permission: 'view' })).rejects.toThrow(
      DocumentForbiddenError
    )
    await expect(company.resolveShare(share.id, { secret })).rejects.toThrow()
    await expect(change()).rejects.toThrow()
    await expect(company.rotateShare('owner', documentId, share.id)).rejects.toThrow()
    await expect(change('short')).rejects.toThrow()
    expect((await change(first)).protected).toBe(true)
    const resolve = (value: string, password?: string) =>
      company.resolveShare(share.id, { secret: value, password })
    await expect(resolve(secret)).rejects.toThrow()
    await expect(resolve(secret, next)).rejects.toThrow()
    const session = (await resolve(secret, first)).accessSecret
    if (!session) throw new Error('Expected a session')
    expect((await resolve(session)).documentId).toBe(documentId)
    expect(JSON.stringify(await company.listShares('owner', documentId))).not.toContain(first)
    await change(next)
    await expect(resolve(session)).rejects.toThrow()
    await expect(resolve(secret, first)).rejects.toThrow()
    const reader = (await resolve(secret, next)).accessSecret
    if (!reader) throw new Error('Missing new session')
    const rotated = await company.rotateShare('owner', documentId, share.id)
    await expect(resolve(reader)).rejects.toThrow()
    await expect(resolve(secret, next)).rejects.toThrow()
    expect((await resolve(rotated.secret, next)).documentId).toBe(documentId)
    await company.revokeShare('owner', documentId, share.id)
    await expect(resolve(rotated.secret, next)).rejects.toThrow()
  } finally {
    await ctx.runtime.close()
  }
}, 30000)
test('a shared link rate limit survives requests from another service instance and never locks another document link', async () => {
  const ctx = await seedSharing()
  const { documentId, sharing } = ctx
  try {
    const make = () =>
      sharing.createShare('owner', documentId, { permission: 'view', password: first })
    const a = await make(),
      b = await make()
    for (let i = 0; i < 5; i++)
      await expect(
        sharing.resolveShare(a.share.id, { secret: a.secret, password: next })
      ).rejects.toThrow()
    await expect(
      createDocumentSharingService(ctx.runtime.database).resolveShare(a.share.id, {
        secret: a.secret,
        password: first
      })
    ).rejects.toThrow('Too many attempts')
    expect(
      (await sharing.resolveShare(b.share.id, { secret: b.secret, password: first })).documentId
    ).toBe(documentId)
  } finally {
    await ctx.runtime.close()
  }
}, 30000)
