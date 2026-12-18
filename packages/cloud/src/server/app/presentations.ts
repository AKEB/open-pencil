import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const partSchema = v.strictObject({
  uploadId: v.pipe(v.string(), v.uuid()),
  checksum: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  part: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(31)),
  chunk: v.pipe(v.string(), v.minLength(1), v.maxLength(768 * 1024), v.regex(/^[ -~]+$/)),
  final: v.boolean()
})
const percent = v.pipe(v.number(), v.minValue(0), v.maxValue(100))
const id = v.pipe(v.string(), v.uuid())
const schema = v.pipe(
  v.array(
    v.strictObject({
      image: v.pipe(v.string(), v.regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/)),
      links: v.pipe(
        v.array(
          v.strictObject({
            x: percent,
            y: percent,
            w: percent,
            h: percent,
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
export function presentations(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.post('/manage/:document', async (c) => {
    const documentId = c.req.param('document')
    const author = c.get('actor').userId
    if (!v.is(id, documentId) || !c.req.header('content-type')?.startsWith('application/json'))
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
      const { uploadId, part, chunk, final, checksum } = staged.output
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
        .select('payload')
        .where('documentId', '=', documentId)
        .where('author', '=', author)
        .where('uploadId', '=', uploadId)
        .where('checksum', '=', checksum)
        .where('nextPart', '=', part)
        .where('expires', '>', new Date())
        .executeTakeFirst()
      if (!prev) return c.json({ error: 'Upload expired or replaced' }, 409)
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
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
      if (
        Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('') !==
        checksum
      )
        return c.json({ error: 'Checksum mismatch' }, 400)
      const decoded = v.safeParse(v.pipe(v.string(), v.parseJson()), payload)
      if (!decoded.success) return c.json({ error: 'Invalid payload' }, 400)
      body = decoded.output
    }
    const parsed = v.safeParse(schema, body)
    if (
      !parsed.success ||
      parsed.output.some((f) => f.links.some((l) => l.to >= parsed.output.length))
    )
      return c.json({ error: 'Invalid presentation' }, 400)
    const row = {
      author,
      token: crypto.randomUUID(),
      payload: JSON.stringify(parsed.output),
      expires: new Date(Date.now() + 86400000)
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
      return true
    })
    if (!saved) return c.json({ error: 'Upload conflict' }, 409)
    return c.json({ token: row.token })
  })
  app.get('/:token/:page', async (c) => {
    const token = c.req.param('token')
    const index = Number(c.req.param('page'))
    if (!v.is(id, token) || !Number.isSafeInteger(index) || index < 0) return c.notFound()
    const row = await db
      .selectFrom('documentPresentation')
      .selectAll()
      .where('token', '=', token)
      .where('expires', '>', new Date())
      .executeTakeFirst()
    if (!row) return c.notFound()
    const rights = await resolveDocumentAccess(db, row.author, row.documentId)
    if (!rights?.canManageSharing || rights.permission !== 'edit') return c.notFound()
    const member = await db
      .selectFrom('document')
      .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
      .where('document.id', '=', row.documentId)
      .where('workspaceMember.userId', '=', c.get('actor').userId)
      .select('workspaceMember.userId')
      .executeTakeFirst()
    if (!member) return c.notFound()
    const slides = v.parse(v.pipe(v.string(), v.parseJson(), schema), row.payload)
    const screen = slides[index]
    const trail = c.req.query('trail') ?? ''
    if (trail && !/^\d{1,2}(?:,\d{1,2}){0,99}$/.test(trail)) return c.notFound()
    const history = trail ? trail.split(',').map(Number) : []
    if (history.some((i) => i >= slides.length)) return c.notFound()
    const base = '/api/presentations/' + token + '/'
    function destination(to: number) {
      const stack = history.slice()
      if (to < 0) to = stack.pop() ?? 0
      else stack.push(index)
      return base + to + (stack.length ? '?trail=' + stack.slice(-100).join(',') : '')
    }
    if (!screen) return c.notFound()
    c.header('Cache-Control', 'no-store, private')
    c.header('Referrer-Policy', 'no-referrer')
    c.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; sandbox allow-top-navigation-by-user-activation"
    )
    const links = screen.links
      .map(
        (l) =>
          `<a aria-label="${l.to < 0 ? 'Back' : 'Screen ' + (l.to + 1)}" href="${destination(l.to)}" style="left:${l.x}%;top:${l.y}%;width:${l.w}%;height:${l.h}%"></a>`
      )
      .join('')
    return c.html(
      `<!doctype html><meta name="viewport" content="width=device-width"><title>Prototype</title><style>body{margin:0;background:#202124;display:grid;min-height:100vh;place-items:center}main{position:relative}img{display:block;max-width:100vw;max-height:100vh}a{position:absolute}a:hover{background:#0088ff30}</style><main><img alt="" src="${screen.image}">${links}</main><a style="top:8px;right:8px;color:white;background:#222;padding:6px" href="${base}0">Restart</a>`
    )
  })
  return app
}
