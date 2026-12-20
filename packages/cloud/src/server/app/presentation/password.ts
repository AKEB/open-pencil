import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { LinkRetryError } from '#cloud/server/sharing/errors'
import { hasPass, LINK_PASS_SECONDS, protectedLink, unlock } from '#cloud/server/sharing/password'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { html } from 'hono/html'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

type RequestContext = Context<CloudAPIEnvironment>
type Database = Kysely<CloudDatabase>
export const playLock = (token: string) => 'play:' + token
const cookieName = (token: string) => 'presentation-' + token
export async function checkPass(
  db: Database,
  c: RequestContext,
  token: string,
  required: boolean,
  screen: boolean
) {
  const key = playLock(token)
  if (!(await protectedLink(db, key))) return required ? c.notFound() : null
  if (await hasPass(db, key, getCookie(c, cookieName(token)) ?? '')) return null
  c.header('Cache-Control', 'private, no-store')
  if (screen || c.req.query('check') === '1') return c.body(null, 403)
  const nonce = crypto.randomUUID().replaceAll('-', '')
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  )
  return c.render(
    html`<!doctype html>
      <html lang="en">
        <meta name="viewport" content="width=device-width, initial-scale=1" /><title>
          Private prototype
        </title>
        <style nonce="${nonce}">
          body {
            font: 16px system-ui;
            margin: 10vh auto;
            max-width: 24rem;
            padding: 1rem;
            color: #162e47;
          }
          input,
          button {
            display: block;
            padding: 0.65rem;
            margin-top: 1rem;
            font: inherit;
            border: 1px solid #9eafbf;
            border-radius: 6px;
          }
          button {
            background: #153c60;
            color: white;
            cursor: pointer;
          }
        </style>
        <h1>Private prototype</h1>
        <form>
          <label
            >Link password<input
              type="password"
              autocomplete="off"
              required
              maxlength="128" /></label
          ><button>Open prototype</button>
        </form>
        <p role="alert"></p>
        <script nonce="${nonce}">
          const form = document.querySelector('form'),
            input = form.querySelector('input'),
            error = document.querySelector('p')
          form.onsubmit = async (event) => {
            event.preventDefault()
            const button = form.querySelector('button')
            if (button.disabled) return
            button.disabled = true
            const password = input.value
            input.value = ''
            try {
              const result = await fetch('./unlock', {
                method: 'POST',
                redirect: 'error',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password })
              })
              if (result.status === 204) {
                location.reload()
                return
              }
              error.textContent =
                result.status === 429
                  ? 'Too many attempts. Try again in a minute.'
                  : 'Check the link password and access.'
            } catch {
              error.textContent = 'Unable to contact the server.'
            } finally {
              button.disabled = false
              input.focus()
            }
          }
        </script>
      </html>`
  )
}
const requestSchema = v.strictObject({
  password: v.pipe(v.string(), v.minLength(1), v.maxLength(128))
})
export async function unlockPlay(db: Database, c: RequestContext, token: string) {
  c.header('Cache-Control', 'private, no-store')
  if (
    c.req.header('content-type')?.split(';')[0] !== 'application/json' ||
    c.req.header('sec-fetch-site') === 'cross-site'
  )
    return c.notFound()
  const result = v.safeParse(requestSchema, await c.req.json().catch(() => null))
  if (!result.success) return c.body(null, 400)
  try {
    const pass = await unlock(db, playLock(token), result.output.password)
    const url = new URL(c.req.url)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    setCookie(c, cookieName(token), pass, {
      secure: !local || url.protocol === 'https:',
      httpOnly: true,
      sameSite: 'Strict',
      path: '/api/presentations/' + token + '/',
      maxAge: LINK_PASS_SECONDS
    })
    return c.body(null, 204)
  } catch (error) {
    return error instanceof LinkRetryError ? c.body(null, 429) : c.body(null, 403)
  }
}
