import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { documentParams, validatedParams } from '#cloud/server/validation'
import { bytesToHex } from '@noble/hashes/utils.js'
import { compact } from 'es-toolkit'
import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { cardStyles } from './cards'
import { presentationControls } from './controls'
import { installGuestRoutes, invited } from './guests'
import { navigation, guestBookmark } from './navigation'
import { player } from './player'
const partSchema = v.strictObject({
  uploadId: v.pipe(v.string(), v.uuid()),
  checksum: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  part: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(31)),
  chunk: v.pipe(v.string(), v.minLength(1), v.maxLength(768 * 1024), v.regex(/^[ -~]+$/)),
  final: v.boolean()
})
const percentSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(100))
const idSchema = v.pipe(v.string(), v.uuid())
const screensSchema = v.pipe(
  v.array(
    v.strictObject({
      image: v.pipe(v.string(), v.regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/)),
      fields: v.optional(
        v.pipe(
          v.array(
            v.strictObject({
              x: percentSchema,
              y: percentSchema,
              w: percentSchema,
              h: percentSchema,
              slot: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32))),
              cards: v.optional(v.boolean()),
              rows: v.optional(
                v.pipe(
                  v.array(
                    v.pipe(
                      v.array(v.pipe(v.string(), v.maxLength(100))),
                      v.minLength(1),
                      v.maxLength(8)
                    )
                  ),
                  v.minLength(1),
                  v.maxLength(51),
                  v.check((rows) => rows.every((row) => row.length === rows[0]?.length))
                )
              )
            })
          ),
          v.maxLength(32)
        )
      ),
      outside: v.optional(v.boolean()),
      dim: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1))),
      links: v.pipe(
        v.array(
          v.strictObject({
            x: percentSchema,
            y: percentSchema,
            w: percentSchema,
            h: percentSchema,
            key: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535))),
            timer: v.optional(v.pipe(v.number(), v.minValue(100), v.maxValue(600000))),
            overlay: v.optional(v.literal(true)),
            swap: v.optional(v.literal(true)),
            drag: v.optional(v.literal(true)),
            to: v.pipe(v.number(), v.integer(), v.minValue(-1), v.maxValue(99))
          })
        ),
        v.maxLength(500)
      )
    })
  ),
  v.minLength(1),
  v.maxLength(100)
)

/** A single replaceable raster presentation per file. Never return a document download or issue a grant. */
export function presentations(
  db: Kysely<CloudDatabase>,
  policy: CloudPolicy,
  deploymentMode: 'official' | 'self-hosted'
) {
  const app = new Hono<CloudAPIEnvironment>()
  const authorize = installGuestRoutes(app, db, policy, deploymentMode)
  async function manages(user: string, id: string) {
    if (!v.is(idSchema, id)) return false
    const access = await resolveDocumentAccess(db, user, id)
    return access?.permission === 'edit' && access.canManageSharing
  }
  app.get('/manage/:documentId/current', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const id = c.req.valid('param').documentId
    const user = c.get('actor').userId
    if (!(await manages(user, id))) return c.notFound()
    const row = await db
      .selectFrom('documentPresentation')
      .select(['token', 'author', 'expires', 'guestId', 'guestToken'])
      .where('documentId', '=', id)
      .where('expires', '>', new Date())
      .executeTakeFirst()
    if (!row) return c.json(null)
    return c.json({
      token: row.token,
      expires: row.expires.toISOString(),
      guestId: row.author === user && row.guestToken === row.token ? row.guestId : null
    })
  })
  app.post('/manage/:documentId/revoke', documentParams, async (c) => {
    const id = c.req.valid('param').documentId
    if (!(await manages(c.get('actor').userId, id))) return c.notFound()
    if (!c.req.header('content-type')?.startsWith('application/json'))
      return c.json({ error: 'Expected JSON' }, 400)
    const input = v.safeParse(
      v.strictObject({ token: idSchema }),
      await c.req.json().catch(() => null)
    )
    if (!input.success) return c.json({ error: 'Invalid link' }, 400)
    const result = await db
      .deleteFrom('documentPresentation')
      .where('documentId', '=', id)
      .where('token', '=', input.output.token)
      .executeTakeFirst()
    if (!result.numDeletedRows) return c.json({ error: 'Presentation changed' }, 409)
    return c.json({ ok: true })
  })
  app.post('/manage/:documentId', documentParams, async (c) => {
    const documentId = c.req.valid('param').documentId
    const author = c.get('actor').userId
    if (
      !v.is(idSchema, documentId) ||
      !c.req.header('content-type')?.startsWith('application/json')
    )
      return c.notFound()
    const rights = await resolveDocumentAccess(db, author, documentId)
    if (!rights?.canManageSharing || rights.permission !== 'edit') return c.notFound()
    let body: unknown = await c.req.json().catch(() => undefined)
    if (body === null) {
      await db.transaction().execute(async (tx) => {
        await tx.deleteFrom('presentationUpload').where('documentId', '=', documentId).execute()
        await tx.deleteFrom('documentPresentation').where('documentId', '=', documentId).execute()
      })
      return c.json({ token: null })
    }
    const staged = v.safeParse(partSchema, body)
    if (staged.success) {
      const part = await appendPart(staged.output)
      if (part instanceof Response) return part
      body = part.payload
    }
    async function appendPart(input: v.InferOutput<typeof partSchema>) {
      const { uploadId, part, chunk, final, checksum } = input
      const expires = new Date(Date.now() + 600000)
      if (part === 0) {
        if (final) return c.json({ error: 'Unexpected final part' }, 400)
        await db.deleteFrom('presentationUpload').where('expires', '<', new Date()).execute()
        const values = { author, uploadId, payload: chunk, checksum, nextPart: 1, expires }
        await db
          .insertInto('presentationUpload')
          .values({ documentId, ...values })
          .onConflict((o) => o.column('documentId').doUpdateSet(values))
          .execute()
        return c.json({ next: 1 })
      }
      const prev = await db
        .selectFrom('presentationUpload')
        .select(['payload', 'nextPart'])
        .where('documentId', '=', documentId)
        .where('author', '=', author)
        .where('uploadId', '=', uploadId)
        .where('checksum', '=', checksum)
        .where('expires', '>', new Date())
        .executeTakeFirst()
      if (!prev) return c.json({ error: 'Upload expired or replaced' }, 409)
      // Acknowledgement lost after commit. A retry with the same bytes must not append twice.
      if (
        !final &&
        prev.nextPart === part + 1 &&
        prev.payload.length === chunk.length * (part + 1) &&
        prev.payload.endsWith(chunk)
      )
        return c.json({ next: prev.nextPart })
      if (prev.nextPart !== part) return c.json({ error: 'Unexpected part' }, 409)
      const payload = prev.payload + chunk
      if (!final) {
        const update = await db
          .updateTable('presentationUpload')
          .set({ nextPart: part + 1, payload, expires })
          .where('documentId', '=', documentId)
          .where('uploadId', '=', uploadId)
          .where('author', '=', author)
          .where('checksum', '=', checksum)
          .where('nextPart', '=', part)
          .executeTakeFirst()
        if (!update.numUpdatedRows) return c.json({ error: 'Upload conflict' }, 409)
        return c.json({ next: part + 1 })
      }
      if (!(await matchesChecksum(payload, checksum)))
        return c.json({ error: 'Checksum mismatch' }, 400)
      const decoded = v.safeParse(v.pipe(v.string(), v.parseJson()), payload)
      if (!decoded.success) return c.json({ error: 'Invalid payload' }, 400)
      return { payload: decoded.output }
    }
    const envelope = v.safeParse(
      v.strictObject({ hours: v.picklist([1, 4, 8, 24]), screens: v.unknown() }),
      body
    )
    const hours = envelope.success ? envelope.output.hours : 24
    const parsed = v.safeParse(screensSchema, envelope.success ? envelope.output.screens : body)
    if (!parsed.success || !validLinks(parsed.output))
      return c.json({ error: 'Invalid presentation' }, 400)
    const row = {
      author,
      guestId: null,
      guestToken: null,
      token: crypto.randomUUID(),
      payload: JSON.stringify(parsed.output),
      expires: new Date(Date.now() + hours * 3600000)
    }
    const saved = await db.transaction().execute(async (tx) => {
      let cleanup = tx.deleteFrom('presentationUpload').where('documentId', '=', documentId)
      if (staged.success) {
        const { uploadId, checksum, part } = staged.output
        cleanup = cleanup
          .where('uploadId', '=', uploadId)
          .where('author', '=', author)
          .where('checksum', '=', checksum)
          .where('nextPart', '=', part)
      }
      const removed = await cleanup.executeTakeFirst()
      if (staged.success && !removed.numDeletedRows) return false
      await tx
        .insertInto('documentPresentation')
        .values({ ...row, documentId })
        .onConflict((o) => o.column('documentId').doUpdateSet(row))
        .execute()
      await tx
        .deleteFrom('linkLock')
        .where('documentId', '=', documentId)
        .where('id', 'like', 'play:%')
        .execute()
      return true
    })
    if (!saved) return c.json({ error: 'Upload conflict' }, 409)
    return c.json({ token: row.token })
  })
  app.get('/:token/play', validatedParams(v.object({ token: idSchema })), async (c) => {
    c.header('Cache-Control', 'no-store, private')
    c.header('Referrer-Policy', 'no-referrer')
    const token = c.req.valid('param').token
    if (!v.is(idSchema, token)) return c.notFound()
    const row = await db
      .selectFrom('documentPresentation')
      .select(['author', 'documentId', 'guestId', 'guestToken'])
      .where('token', '=', token)
      .where('expires', '>', new Date())
      .executeTakeFirst()
    if (!row) return c.notFound()
    const refused = await authorize(c, row, token, false)
    if (refused) return refused
    if (c.req.query('check') === '1') return c.body(null, 204)
    const nonce = crypto.randomUUID().replaceAll('-', '')
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-src 'self'; style-src 'unsafe-inline'; img-src data:`
    )
    return c.render(
      html`<!doctype html>
        <meta name="viewport" content="width=device-width, initial-scale=1" /><title>
          Prototype
        </title>
        <style>
          body {
            margin: 0;
            background: #202124;
            color: white;
            display: flex;
            flex-direction: column;
            height: 100vh;
            height: 100dvh;
          }
          button {
            align-self: end;
            margin: 4px;
            padding: 6px 12px;
          }
          main {
            flex: 1;
            min-height: 0;
          }
          iframe {
            display: block;
            border: 0;
            width: 100%;
            height: 100%;
          }
        </style>
        <button type="button">Restart</button>
        <main aria-live="polite"></main>
        <script nonce="${nonce}">
          ${raw(player)}
        </script>`
    )
  })
  app.get(
    '/:token/:page',
    validatedParams(
      v.object({ token: idSchema, page: v.pipe(v.string(), v.regex(/^(0|[1-9][0-9]?)$/)) })
    ),
    async (c) => {
      const token = c.req.valid('param').token
      const index = Number(c.req.valid('param').page)
      if (!v.is(idSchema, token) || !Number.isSafeInteger(index) || index < 0) return c.notFound()
      const row = await db
        .selectFrom('documentPresentation')
        .selectAll()
        .where('token', '=', token)
        .where('expires', '>', new Date())
        .executeTakeFirst()
      if (!row) return c.notFound()
      const refused = await authorize(c, row, token, true)
      if (refused) return refused
      const slides = v.parse(v.pipe(v.string(), v.parseJson(), screensSchema), row.payload)
      const screen = slides[index]
      const base = '/api/presentations/' + token + '/'
      const nav = navigation(
        base,
        slides.length,
        index,
        c.req.query('trail'),
        c.req.query('layers')
      )
      if (!nav || !screen) return c.notFound()
      // A legacy guest bookmark opens the revocation-aware shell. Screen fetches
      // inside it stay opaque and never receive Cloud credentials in script.
      const bookmark = guestBookmark(
        invited(row.guestId, c.get('actor').userId),
        c.req.header('sec-fetch-dest'),
        index,
        c.req.query()
      )
      if (bookmark) {
        c.header('Cache-Control', 'private, no-store')
        c.header('Referrer-Policy', 'no-referrer')
        return c.redirect(base + 'play?' + bookmark, 302)
      }
      const { parents } = nav
      const close = nav.destination({ to: -1 })
      const backdrops = parents.map((id, i) => {
        const above = slides[parents[i + 1] ?? index]
        const parent = slides[id]
        if (!parent || !above) return html``
        return html`<div class="backdrop" aria-hidden="true" inert>
          <img alt="" src="${parent.image}" />
          <div class="shade" style="opacity:${above.dim ?? 0.4}"></div>
        </div>`
      })
      const dismiss =
        parents.length && screen.outside
          ? html`<a class="dismiss" data-dismiss="1" aria-label="Close dialog" href="${close}"></a>`
          : html``
      const escape = parents.length ? html`<a hidden data-escape="1" href="${close}"></a>` : html``
      const nonce = crypto.randomUUID().replaceAll('-', '')
      c.header('X-Presentation-Screen', '1')
      const controls = screen.links.length > 0 || screen.fields?.length || parents.length > 0
      const controlPolicy = controls
        ? `script-src 'nonce-${nonce}'; sandbox allow-scripts`
        : 'sandbox'
      c.header('Cache-Control', 'no-store, private')
      c.header('Referrer-Policy', 'no-referrer')
      c.header(
        'Content-Security-Policy',
        `default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; ${controlPolicy} allow-top-navigation-by-user-activation`
      )
      const links = screen.links.map((l) => {
        const scroll =
          !!l.key && [33, 34, 37, 39].includes(l.key) && l.w === 0 && l.h === 0 && l.to >= 0
        const href = nav.destination(l, scroll)
        if (!href) return html``
        let attrs = html``
        if (scroll) attrs = html`hidden data-key="${l.key}" data-scroll="${l.key}"`
        else if (l.key) attrs = html`hidden data-key="${l.key}"`
        else if (l.timer) attrs = html`hidden data-timer="${l.timer}"`
        else if (l.drag) attrs = html`draggable="false" data-drag="1"`
        return html`<a
          ${attrs}
          aria-label="${l.to < 0 ? 'Back' : 'Screen ' + (l.to + 1)}"
          href="${href}"
          style="left:${l.x}%;top:${l.y}%;width:${l.w}%;height:${l.h}%"
        ></a>`
      })
      const fields =
        screen.fields?.map((b, i) =>
          b.rows
            ? html`<section
                class="${b.cards ? 'record-cards' : ''}"
                data-records="${b.slot ?? 0}"
                style="position:absolute;overflow:auto;background:white;color:black;left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%"
              >
                <input
                  type="search"
                  aria-label="Filter"
                  placeholder="⌕"
                  autocomplete="off"
                  maxlength="100"
                />
                <table>
                  <thead>
                    <tr>
                      ${b.rows[0]?.map((cell) => html`<th>${cell}</th>`)}
                    </tr>
                  </thead>
                  <tbody>
                    ${b.rows.slice(1).map(
                      (row) =>
                        html`<tr>
                          ${row.map((cell) => html`<td>${cell}</td>`)}
                        </tr>`
                    )}
                  </tbody>
                </table>
              </section>`
            : html`<input
                data-slot="${b.slot ?? 0}"
                aria-label="Demo ${i + 1}"
                maxlength="128"
                autocomplete="off"
                spellcheck="false"
                style="position:absolute;box-sizing:border-box;background:transparent;left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%"
              />`
        ) ?? []
      return c.render(
        html`<!doctype html>
          <meta
            http-equiv="Content-Security-Policy"
            content="connect-src 'none';frame-src 'none'; form-action 'none'"
          /><meta name="viewport" content="width=device-width" /><title>Prototype</title
          ><style>
            [data-records] tr[aria-selected='true'] {
              background: #dbeafe;
            }
            [data-records] table {
              width: 100%;
              border-collapse: collapse;
              font: 14px system-ui;
            }
            [data-records] input {
              background: white;
              position: sticky;
              top: 0;
              width: 100%;
              padding: 5px;
            }
            [data-records] td,
            [data-records] th {
              padding: 4px;
              border: 1px solid #ddd;
            }
            body {
              margin: 0;
              background: #202124;
              display: grid;
              min-height: 100vh;
              place-items: center;
            }
            .backdrop,
            .shade,
            .dismiss {
              position: fixed;
              inset: 0;
              display: grid;
              place-items: center;
            }
            .backdrop {
              pointer-events: none;
            }
            .shade {
              background: black;
            }
            .dismiss:hover {
              background: transparent;
            }
            main {
              position: relative;
            }
            img {
              display: block;
              max-width: 100vw;
              max-height: 100vh;
            }
            a {
              position: absolute;
            }
            a[data-drag] {
              touch-action: none;
            }
            a:hover {
              background: #0088ff30;
            }
            ${raw(cardStyles)}
          </style>
          ${backdrops}${dismiss}${escape}
          <main><img alt="" src="${screen.image}" />${links}${fields}</main>
          <a
            data-restart
            style="top:8px;right:8px;color:white;background:#222;padding:6px"
            href="${base}0"
            >Restart</a
          >${
            controls
              ? html`<script nonce="${nonce}">
                  ${raw(presentationControls)}
                </script>`
              : html``
          }`
      )
    }
  )
  return app
}

function validLinks(screens: v.InferOutput<typeof screensSchema>) {
  return screens.every(
    (f) =>
      !f.fields?.some((b) => (b.cards ? !b.rows : b.rows && b.rows.length < 2)) &&
      !f.fields?.some((b) => b.slot && b.rows && b.slot + (b.rows[0]?.length ?? 0) > 33) &&
      f.links.every(
        (l) =>
          l.to < screens.length &&
          (!l.swap || l.overlay === true) &&
          (!l.overlay || l.to >= 0) &&
          compact([l.drag, l.key, l.timer]).length <= 1
      )
  )
}
async function matchesChecksum(payload: string, checksum: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(hash)) === checksum
}
