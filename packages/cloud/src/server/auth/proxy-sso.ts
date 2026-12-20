import type { CloudDatabase } from '#cloud/server/db'
import { recordGrant } from '#cloud/server/db/access-audit'
import { createAuthEndpoint, getSessionFromCtx } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import type { Kysely } from 'kysely'

import { proxyIdentitySchema, type ProxyIdentity } from './schema'

const providerId = 'mglabs-proxy'

/** Deliberately pathless: only the Node runtime can invoke this endpoint. */
export function proxySSO(
  audit: Kysely<CloudDatabase> | undefined,
  onCreated?: (userId: string, identity: ProxyIdentity) => Promise<void>
) {
  return {
    id: providerId,
    endpoints: {
      signInFromProxy: createAuthEndpoint(
        { method: 'POST', requireHeaders: true, body: proxyIdentitySchema },
        async (ctx) => {
          const { login, email } = ctx.body
          const adapter = ctx.context.internalAdapter
          const key = { providerId, accountId: login }
          const owner = await adapter.findAccountOwnerByKey(key)
          let user = owner?.kind === 'owned' ? owner.user : null

          let firstLogin = false
          if (!user && !owner && !(await adapter.findUserByEmail(email))) {
            try {
              const created = await adapter.createOAuthUser(
                { name: login, email, emailVerified: true },
                key
              )
              user = created.user
              firstLogin = true
            } catch (error) {
              // A simultaneous first entry may have committed this identity ahead of us.
              const concurrentOwner = await adapter.findAccountOwnerByKey(key)
              if (concurrentOwner?.kind !== 'owned') throw error
              user = concurrentOwner.user
            }
          }

          // A different corporate login must never take over a Cloud account by email alone.
          if (
            !user ||
            user.email !== email ||
            !user.emailVerified ||
            ('banned' in user && user.banned)
          ) {
            return new Response(null, { status: 403 })
          }

          if (firstLogin) await onCreated?.(user.id, ctx.body)
          const current = await getSessionFromCtx(ctx)
          if (current?.user.id === user.id) return ctx.json({ userId: user.id })

          const session = await adapter.createSession(user.id)
          if (audit)
            await recordGrant(audit, user.id, user.id, {
              action: 'session.proxy-issued',
              subjectType: 'user'
            })
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ userId: user.id })
        }
      )
    }
  }
}
