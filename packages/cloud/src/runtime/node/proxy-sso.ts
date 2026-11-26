import type { CloudAuthAdapter } from '#cloud/server/auth/adapter'
import { proxyIdentitySchema } from '#cloud/server/auth/proxy-sso'
import * as v from 'valibot'

const signInPages = new Set(['/', '/welcome', '/auth/device', '/auth/sign-in'])

/** The private Node listener receives identity headers only from its deployment gateway. */
export function withProxySSO(
  fetch: (request: Request) => Promise<Response>,
  signIn: NonNullable<CloudAuthAdapter['signInFromProxy']>
): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname } = new URL(request.url)
    if (
      request.method !== 'GET' ||
      (!signInPages.has(pathname) && !pathname.startsWith('/documents/'))
    ) {
      return fetch(request)
    }

    const identity = v.safeParse(proxyIdentitySchema, {
      login: request.headers.get('x-openpencil-sso-login'),
      email: request.headers.get('x-openpencil-sso-email')
    })
    if (!identity.success) return new Response(null, { status: 401 })

    const headers = new Headers(request.headers)
    headers.delete('authorization')
    const signedIn = await signIn(headers, identity.output)
    if (!signedIn.ok) return new Response(null, { status: signedIn.status })

    const response = await fetch(request)
    const resultHeaders = new Headers(response.headers)
    for (const cookie of signedIn.headers.getSetCookie()) resultHeaders.append('Set-Cookie', cookie)
    resultHeaders.set('Cache-Control', 'private, no-store')
    return new Response(response.body, { status: response.status, headers: resultHeaders })
  }
}
