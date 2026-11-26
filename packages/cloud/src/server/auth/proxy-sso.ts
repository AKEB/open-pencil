import { createAuthEndpoint, getSessionFromCtx } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import * as v from 'valibot'

const providerId = 'mglabs-proxy'

export const proxyIdentitySchema = v.object({
  login: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.regex(/^[a-z0-9][a-z0-9_.@-]{0,127}$/)),
  email: v.pipe(
    v.string(),
    v.trim(),
    v.toLowerCase(),
    v.maxLength(254),
    v.email(),
    v.regex(/^[^,]+$/)
  )
})

export type ProxyIdentity = v.InferOutput<typeof proxyIdentitySchema>

/** Deliberately pathless: only the Node runtime can invoke this endpoint. */
export function proxySSO() {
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

          if (!user && !owner && !(await adapter.findUserByEmail(email))) {
            try {
              const created = await adapter.createOAuthUser(
                { name: login, email, emailVerified: true },
                key
              )
              user = created.user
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

          const current = await getSessionFromCtx(ctx)
          if (current?.user.id === user.id) return ctx.json({ userId: user.id })

          const session = await adapter.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ userId: user.id })
        }
      )
    }
  }
}
