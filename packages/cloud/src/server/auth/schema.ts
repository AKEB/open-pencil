import * as v from 'valibot'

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
