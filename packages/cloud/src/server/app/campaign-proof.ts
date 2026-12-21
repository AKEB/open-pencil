import { campaignSchema as kitSchema } from '#cloud/contract'
import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { validImageAttachment } from '#cloud/services/image-attachment'
import { Hono } from 'hono'
import { imageSize } from 'image-size'
import { toUint8Array, fromUint8Array } from 'js-base64'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const text = (size: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(size), v.regex(/^[^\p{Cc}\p{Cf}]+$/u))
const changesSchema = v.strictObject({
  revision: v.pipe(v.string(), v.uuid()),
  title: text(28),
  photo: v.union([
    v.literal(''),
    v.pipe(v.string(), v.maxLength(720000), v.regex(/^[A-Za-z0-9+/]+=*$/))
  ]),
  width: v.picklist([768, 1440])
})
function validPicture(photo: string, approved = false) {
  try {
    const data = toUint8Array(photo)
    if (
      data.length > 524288 ||
      fromUint8Array(data) !== photo ||
      !(
        validImageAttachment(data, 'image/png') ||
        (approved && validImageAttachment(data, 'image/jpeg'))
      )
    )
      return false
    const { width, height } = imageSize(data)
    return width * height <= (approved ? 16000000 : 4194304)
  } catch {
    return false
  }
}
export function validCampaign(content: string) {
  const kit = v.safeParse(kitSchema, content)
  return kit.success && (!kit.output.artwork || validPicture(kit.output.artwork, true))
}
function escape(raw: string) {
  return raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
function proof(kit: v.InferOutput<typeof kitSchema>, changes: v.InferOutput<typeof changesSchema>) {
  const [bg, fg, accent] = {
    night: ['#17152e', '#f6f4ff', '#bcafff'],
    paper: ['#ffeedb', '#360f22', '#ff9475'],
    leaf: ['#0c382d', '#ffffff', '#d6f576']
  }[kit.style]
  const { title } = changes
  const photo = changes.photo || kit.artwork || ''
  const mime = photo.startsWith('/9j/') ? 'image/jpeg' : 'image/png'
  const w = kit.format?.width ?? changes.width
  const h = kit.format?.height ?? (w === 768 ? 432 : 640),
    m = kit.format?.margin ?? w / 16,
    split = w * 0.56
  // The photo and title are in separate fixed clips, painted before the brand.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><clipPath id="art"><rect x="${split}" y="${m}" width="${w - split - m}" height="${h - 2 * m}"/></clipPath><clipPath id="headline"><rect x="${m}" y="${h * 0.3}" width="${w * 0.46}" height="${h * 0.35}"/></clipPath></defs>
<rect width="100%" height="100%" fill="${bg}"/>
<image clip-path="url(#art)" x="${split}" y="${m}" width="${w - split - m}" height="${h - 2 * m}" preserveAspectRatio="xMidYMid slice" href="data:${mime};base64,${photo}"/>
<g font-family="${kit.font ?? 'sans-serif'}" font-weight="bold">
<text x="${m}" y="${h * 0.53}" clip-path="url(#headline)" fill="${fg}" font-size="${Math.min(w * 0.052, (w * 0.44) / title.length)}">${escape(title)}</text>
<text x="${m}" y="${m + Math.min(w, h) * 0.03}" font-size="${w * 0.022}" fill="${fg}">${escape(kit.brand)}</text>
<text x="${m}" y="${h - m}" font-size="${w * 0.021}" fill="${accent}">${escape(kit.action)}</text>
</g></svg>`
}
// Workspace viewers can obtain a rendition without acquiring document-edit or template-write access.
export function campaignProof(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.post('/:documentId/campaign-proof', documentParams, async (c) => {
    const { documentId } = c.req.valid('param')
    const user = c.get('actor').userId
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.body(null, 415)
    const input = v.safeParse(changesSchema, await c.req.json().catch(() => null))
    if (!input.success || (input.output.photo && !validPicture(input.output.photo)))
      return c.body(null, 400)
    const entry = await db.transaction().execute(async (tx) => {
      if (!(await resolveDocumentAccess(tx, user, documentId))) return null
      return tx
        .selectFrom('document')
        .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
        .innerJoin('teamTemplate', 'teamTemplate.workspaceId', 'document.workspaceId')
        .where('document.id', '=', documentId)
        .where('workspaceMember.userId', '=', user)
        .where('teamTemplate.kind', '=', 'campaignLayout')
        .where('teamTemplate.revision', '=', input.output.revision)
        .select('teamTemplate.content')
        .forShare()
        .executeTakeFirst()
    })
    if (!entry) return c.notFound()
    const parsed = v.safeParse(kitSchema, entry.content)
    if (!parsed.success) return c.body(null, 409)
    const { lockTitle, title, lockPhoto, artwork } = parsed.output
    if ((lockTitle && title !== input.output.title) || (lockPhoto && input.output.photo))
      return c.body(null, 403)
    if (!input.output.photo && (!artwork || !validPicture(artwork, true))) return c.body(null, 400)
    return c.body(proof(parsed.output, input.output), 200, {
      'Content-Type': 'image/svg+xml;charset=UTF-8',
      'Content-Disposition': 'attachment; filename="campaign.svg"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; img-src data:; sandbox"
    })
  })
  return app
}
