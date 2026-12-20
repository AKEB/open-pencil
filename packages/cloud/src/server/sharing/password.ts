import type { CloudDatabase } from '#cloud/server/db'
import { DocumentForbiddenError } from '#cloud/server/documents/errors'
import { CLOUD_FEATURE_KEYS } from '#cloud/server/policy/keys'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { workspacePolicyContext } from '#cloud/server/policy/workspace'
import { hashPassword, verifyPassword } from 'better-auth/crypto'
import type { Kysely } from 'kysely'

import { randomHex } from '@open-pencil/std/random'

import { hashCapability } from './crypto'
import { DocumentShareInvalidError, LinkRetryError } from './errors'

type Storage = Kysely<CloudDatabase>
export const LINK_PASS_SECONDS = 3600
const WINDOW_MS = 60000
const MAX_FAILURES = 5
export async function requiresPassword(
  db: Storage,
  policy: CloudPolicy | undefined,
  documentId: string,
  deploymentMode: 'official' | 'self-hosted' = 'self-hosted'
) {
  if (!policy) return false
  const context = await workspacePolicyContext(db, { documentId }, { deploymentMode })
  return !context || policy.boolean(CLOUD_FEATURE_KEYS.linkPassword, false, context)
}
export async function passwordVerifier(password: string) {
  if (password.trim().length < 12 || password.length > 128) throw new DocumentForbiddenError()
  return hashPassword(password)
}
export async function protectedLink(db: Storage, id: string) {
  return Boolean(
    await db.selectFrom('linkLock').select('id').where('id', '=', id).executeTakeFirst()
  )
}
// Call with the owning share or presentation row locked. Deleting the verifier
// cascades to all browser passes, including those issued by another process.
export async function replaceLock(db: Storage, id: string, documentId: string, verifier?: string) {
  await db.deleteFrom('linkLock').where('id', '=', id).execute()
  if (verifier)
    await db
      .insertInto('linkLock')
      .values({ id, documentId, verifier, windowStart: new Date(), attempts: 0 })
      .execute()
}
export async function hasPass(db: Storage, id: string, pass: string) {
  if (pass.length !== 64) return false
  return Boolean(
    await db
      .selectFrom('linkPass')
      .select('digest')
      .where('digest', '=', hashCapability(pass))
      .where('lockId', '=', id)
      .where('expires', '>', new Date())
      .executeTakeFirst()
  )
}
export async function unlock(db: Storage, id: string, password: string) {
  if (!password || password.length > 128) throw new DocumentForbiddenError()
  const grant = await db.transaction().execute(async (tx) => {
    const gate = await tx
      .selectFrom('linkLock')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst()
    if (!gate) throw new DocumentShareInvalidError()
    const now = new Date()
    const fresh = now.getTime() - gate.windowStart.getTime() >= WINDOW_MS
    const attempts = fresh ? 0 : gate.attempts
    if (attempts >= MAX_FAILURES) throw new LinkRetryError('Too many attempts')
    const ok = await verifyPassword({ hash: gate.verifier, password })
    await tx
      .updateTable('linkLock')
      .set({ attempts: ok ? 0 : attempts + 1, windowStart: fresh ? now : gate.windowStart })
      .where('id', '=', id)
      .execute()
    if (!ok) return null
    const pass = randomHex(32)
    await tx.deleteFrom('linkPass').where('lockId', '=', id).where('expires', '<=', now).execute()
    await tx
      .insertInto('linkPass')
      .values({
        digest: hashCapability(pass),
        lockId: id,
        expires: new Date(now.getTime() + LINK_PASS_SECONDS * 1000)
      })
      .execute()
    return pass
  })
  if (!grant) throw new DocumentForbiddenError()
  return grant
}
