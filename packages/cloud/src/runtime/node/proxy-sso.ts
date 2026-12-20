import type { CloudAuthAdapter } from '#cloud/server/auth/adapter'
import { proxyIdentitySchema } from '#cloud/server/auth/schema'
import * as v from 'valibot'

const signInPages = new Set(['/', '/welcome', '/auth/device', '/auth/sign-in'])

export function proxyDomains(allowedDomains?: string) {
  const domains = allowedDomains?.split(',').map((value) => value.trim().toLowerCase())
  if (
    domains?.some(
      (domain) =>
        domain.length > 253 ||
        !domain.includes('.') ||
        domain.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
  )
    throw new Error('Invalid OPENPENCIL_PROXY_SSO_DOMAINS')
  return domains
}

/** The private Node listener receives identity headers only from its deployment gateway. */
export function withProxySSO(
  fetch: (request: Request) => Promise<Response>,
  signIn: NonNullable<CloudAuthAdapter['signInFromProxy']>,
  allowedDomains?: string
): (request: Request) => Promise<Response> {
  const domains = proxyDomains(allowedDomains)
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

    if (
      domains &&
      !domains.includes(identity.output.email.slice(identity.output.email.lastIndexOf('@') + 1))
    )
      return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    const headers = new Headers(request.headers)
    headers.delete('authorization')
    const signedIn = await signIn(headers, identity.output)
    if (!signedIn.ok) return new Response(null, { status: signedIn.status })

    // A shared workstation can present a previous employee's session on the
    // first page load. Render the page with the identity just authenticated.
    const cookies = new Map<string, string>()
    function remember(pair: string) {
      const index = pair.indexOf('=')
      if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1))
    }
    for (const pair of headers.get('cookie')?.split(';') ?? []) remember(pair.trim())
    for (const value of signedIn.headers.getSetCookie()) remember(value.split(';')[0] ?? '')
    if (cookies.size)
      headers.set('cookie', Array.from(cookies, ([key, value]) => key + '=' + value).join('; '))
    headers.delete('x-openpencil-sso-login')
    headers.delete('x-openpencil-sso-email')
    // The Node adapter supplies a lazy request without Undici's internal slots.
    // Only GET reaches this branch. Rebuild it from the URL and sanitized headers.
    const response = await fetch(new Request(request.url, { headers, signal: request.signal }))
    const resultHeaders = new Headers(response.headers)
    for (const cookie of signedIn.headers.getSetCookie()) resultHeaders.append('Set-Cookie', cookie)
    resultHeaders.set('Cache-Control', 'private, no-store')
    return new Response(response.body, { status: response.status, headers: resultHeaders })
  }
}
