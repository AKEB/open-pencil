import { Database } from 'bun:sqlite'
import { createHmac, createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { encode, fromUint8Array } from 'js-base64'
import * as v from 'valibot'

import { readKit, selectBrand } from '../src/app/editor/handoff/design-kit.ts'
import { calendarDay, parseOrder } from '../src/app/editor/handoff/order-form.ts'
import { deckTheme } from '../src/app/editor/handoff/palette.ts'
import { formCredential } from './credentials.mjs'
import { catalogRoute, validCart } from './forms/catalog.mjs'
import { authorizeForm, issueFormProof, proofField } from './forms/proof.mjs'
import { hosting } from './hosting.mjs'
import { lifetimeGate } from './link-policy.mjs'

const id = v.pipe(v.string(), v.regex(/^[a-z0-9-]{1,48}$/))
export const settings = v.strictObject({
  project: id,
  mode: v.picklist(['preview', 'published']),
  release: id,
  enabled: v.boolean(),
  acceptOrders: v.boolean(),
  publishedAt: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  expiresAt: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  payload: v.optional(id),
  library: v.optional(
    v.strictObject({
      name: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(128)),
      brand: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(128)),
      version: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2147483647))
    })
  ),
  theme: v.optional(
    v.pipe(
      v.unknown(),
      v.transform((value) => deckTheme(JSON.stringify(value)))
    )
  )
})
const digest = (text) => createHash('sha256').update(text).digest()
function access(request, token) {
  return timingSafeEqual(
    digest(request.headers.get('authorization') ?? ''),
    digest('Basic ' + encode('pilot:' + token))
  )
}
const policy = "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
function page(html, { theme, controls }) {
  const headers = { 'Content-Type': 'text/html;charset=UTF-8' }
  if (!theme) return response(200, html, headers)
  const geometry = controls
    ? ['input', 'button']
        .map(
          (tag) =>
            tag +
            '{min-height:' +
            controls[tag].height +
            'px;border-radius:' +
            controls[tag].radius +
            'px}'
        )
        .join('')
    : ''
  const css = `body{margin:6vh auto;max-width:30rem;padding:1.5rem;background:${theme.background};color:${theme.foreground};font:1rem/1.5 "${theme.font}",sans-serif}input,button{box-sizing:border-box;display:block;width:100%;font:inherit;padding:.6rem;border:1px solid currentColor;border-radius:.4rem}button{background:${theme.accent};color:${theme.background};cursor:pointer}a{color:${theme.accent}}${geometry}`
  const hash = fromUint8Array(digest(css))
  return response(200, html.replace('<h1>', '<style>' + css + '</style><h1>'), {
    ...headers,
    'Content-Security-Policy': policy + "; style-src 'sha256-" + hash + "'"
  })
}
function response(status, body = '', headers = {}) {
  return new Response(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': policy,
      ...headers
    }
  })
}

const REVIEW_MS = 15 * 60 * 1000
function escapeHTML(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
function reviewOrder(secret, spec, state, scope, submission, values, confirmation, browserProof) {
  if (!submission || !spec.confirmation) return response(400)
  const signing = (expires) =>
    createHmac('sha256', secret)
      .update(JSON.stringify(['review', expires, scope, state.payload, spec, submission, values]))
      .digest('hex')
  if (confirmation !== null) {
    if (!/^\d{13}\.[a-f0-9]{64}$/.test(confirmation)) return response(400)
    const [expires, signature] = confirmation.split('.')
    if (
      Number(expires) <= Date.now() ||
      !timingSafeEqual(digest(signing(expires)), digest(signature))
    )
      return response(409, 'Review again')
    return null
  }
  const expires = String(Date.now() + REVIEW_MS)
  const proof = expires + '.' + signing(expires)
  const fields = values
    .map(
      (value, i) =>
        '<p><label>' +
        escapeHTML(spec.fields[i]) +
        ' <input readonly name="f' +
        i +
        '" value="' +
        escapeHTML(value) +
        '"></label></p>'
    )
    .join('')
  const html =
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><h1>' +
    escapeHTML(spec.confirmation.title) +
    '</h1><form method="post" action="/orders/' +
    state.release +
    '"><input type="hidden" name="submission" value="' +
    submission +
    '"><input type="hidden" name="confirmation" value="' +
    proof +
    '">' +
    proofField(browserProof) +
    fields +
    '<button>' +
    escapeHTML(spec.confirmation.button) +
    '</button></form><a href="/">Start over</a>'
  return page(html, state)
}

export function live(state) {
  return state.enabled && (state.expiresAt === undefined || Date.now() < state.expiresAt)
}
function resolveKit(config, approved) {
  const state = v.parse(settings, config)
  const ref = state.library
  if (!ref) return state
  if (!approved) throw new Error('Trusted kit required')
  const kit = readKit(approved())
  if (kit.name !== ref.name || kit.version !== ref.version) return null
  const selected = selectBrand(kit, ref.brand)
  if (state.theme && JSON.stringify(state.theme) !== selected.theme) return null
  return {
    ...state,
    theme: deckTheme(selected.theme),
    controls: selected.components,
    kitHash: digest(JSON.stringify(kit)).toString('hex')
  }
}
export function forms(file, read, credential, origin, approved) {
  const initial = v.parse(settings, read().config)
  const get =
    credential && typeof credential === 'object'
      ? formCredential(initial.mode, credential.env)
      : credential
  function token() {
    const secret = typeof get === 'function' ? get() : get
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(secret ?? ''))
      throw new Error('Set a unique random MGLABS_FORM_TOKEN of 32–128 URL-safe characters')
    return secret
  }
  token()
  const db = new Database(file)
  const policyPath =
    credential && typeof credential === 'object'
      ? credential.env.MGLABS_LINK_POLICY_TOML
      : process.env.MGLABS_LINK_POLICY_TOML
  const eligible = lifetimeGate(db, policyPath)

  db.run('CREATE TABLE IF NOT EXISTS releases(scope TEXT PRIMARY KEY, blueprint TEXT NOT NULL)')
  db.run(
    'CREATE TABLE IF NOT EXISTS orders(scope TEXT NOT NULL, submitted TEXT NOT NULL, data TEXT NOT NULL)'
  )
  db.run(
    'CREATE TABLE IF NOT EXISTS payload_jobs(id TEXT PRIMARY KEY,scope TEXT NOT NULL,collection TEXT NOT NULL,submitted TEXT NOT NULL,answers TEXT NOT NULL,sent TEXT)'
  )
  db.run(
    'CREATE TABLE IF NOT EXISTS order_receipts(scope TEXT NOT NULL,submission TEXT NOT NULL,fingerprint TEXT NOT NULL,PRIMARY KEY(scope,submission))'
  )
  const store = db.transaction((scope, collection, values, submission) => {
    const time = new Date().toISOString()
    const data = JSON.stringify(values)
    if (submission) {
      const fingerprint = digest(JSON.stringify([scope, submission, collection, values])).toString(
        'hex'
      )
      const added = db
        .query('INSERT OR IGNORE INTO order_receipts VALUES(?,?,?)')
        .run(scope, submission, fingerprint)
      if (!added.changes)
        return (
          db
            .query('SELECT fingerprint FROM order_receipts WHERE scope=? AND submission=?')
            .get(scope, submission)?.fingerprint === fingerprint
        )
    }
    db.run('INSERT INTO orders VALUES(?,?,?)', [scope, time, data])
    if (collection)
      db.run('INSERT INTO payload_jobs VALUES(?,?,?,?,?,NULL)', [
        crypto.randomUUID(),
        scope,
        collection,
        time,
        data
      ])
    return true
  })
  const identity = initial.project + '/' + initial.mode
  const publish = db.transaction((scope, blueprint) => {
    db.run('INSERT OR IGNORE INTO releases VALUES(?,?)', [scope, blueprint])
    return (
      db.query('SELECT blueprint FROM releases WHERE scope=?').get(scope).blueprint === blueprint
    )
  })
  function packageSpec(state, spec) {
    return JSON.stringify(
      state.theme || state.library
        ? { spec, theme: state.theme, library: state.library, kitHash: state.kitHash }
        : spec
    )
  }
  async function handle(request) {
    if (!access(request, token()))
      return response(401, '', { 'WWW-Authenticate': 'Basic realm="Pilot"' })
    const { config, plan } = read()
    const state = resolveKit(config, approved)
    if (!state) return response(409, 'Library changed')
    if (!live(state) || identity !== state.project + '/' + state.mode) return response(404)
    const scope = identity + '/' + state.release
    if (!eligible(scope, state.publishedAt !== undefined, state.publishedAt)) return response(404)
    const spec = parseOrder(plan)
    if (!publish(scope, packageSpec(state, spec))) return response(409, 'Release changed')
    const { method } = request
    const url = new URL(request.url)
    if (url.origin !== origin) return response(403)
    const action = '/orders/' + state.release
    const shop =
      method === 'GET' && spec.products ? catalogRoute(url, spec, state.release) : undefined
    if (shop === null) return response(404)
    if (shop?.html) return page(shop.html, state)
    function input(label, i) {
      if (i === 0 && shop?.checkout)
        return '" readonly value="' + escapeHTML(shop.checkout) + '"></label></p>'
      return spec.dateField === label
        ? '" type="date" max="9999-12-31" required></label></p>'
        : '" maxlength="200" required></label></p>'
    }
    const fields = spec.fields
      .map(
        (label, i) =>
          '<p><label>' + label.replaceAll('&', '&amp;') + ' <input name="f' + i + input(label, i)
      )
      .join('')
    if (method === 'GET' && (url.pathname === '/' || shop?.checkout)) {
      const submission = crypto.randomUUID()
      const { header, proof } = issueFormProof(request, token(), scope, submission)
      const html =
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><h1>' +
        spec.title.replaceAll('&', '&amp;') +
        '</h1><form method="post" action="' +
        action +
        '">' +
        '<input type="hidden" name="submission" value="' +
        submission +
        '">' +
        proofField(proof) +
        fields +
        '<button>' +
        spec.button.replaceAll('&', '&amp;') +
        '</button></form>'
      const result = page(html, state)
      if (header) result.headers.set('Set-Cookie', header)
      return result
    }
    if (method !== 'POST' || url.pathname !== action) return response(404)
    return submit(request, state, spec, scope)
  }
  async function submit(request, state, spec, scope) {
    if (!state.acceptOrders) return response(403)
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
      return response(415)
    const body = new URLSearchParams(await request.text())
    const secret = token()
    if (!access(request, secret)) return response(401)
    if (!authorizeForm(request, body, secret, origin, scope)) return response(403)
    return receive(body, state, spec, scope, secret)
  }
  function receive(body, state, spec, scope, secret) {
    const browserProof = body.get('browserProof')
    body.delete('browserProof')
    const submission = body.get('submission')
    if (submission !== null) {
      if (body.getAll('submission').length !== 1 || !v.is(v.pipe(v.string(), v.uuid()), submission))
        return response(400)
      body.delete('submission')
    }
    const confirmation = body.get('confirmation')
    if (confirmation !== null) {
      if (!spec.confirmation || body.getAll('confirmation').length !== 1) return response(400)
      body.delete('confirmation')
    }
    const values = spec.fields.map((_, i) => body.get('f' + i)?.trim())
    if (body.size !== values.length || !values.every((value) => value && value.length <= 200))
      return response(400)
    if (spec.products && !validCart(spec.products, values[0])) return response(400)
    if (spec.dateField && !calendarDay(values[spec.fields.indexOf(spec.dateField)]))
      return response(400)
    return finalize({ state, spec, scope, submission, confirmation, values, secret, browserProof })
  }
  function finalize({
    state,
    spec,
    scope,
    submission,
    confirmation,
    values,
    secret,
    browserProof
  }) {
    const fresh = read()
    if (JSON.stringify(parseOrder(fresh.plan)) !== JSON.stringify(spec))
      return response(409, 'Release changed')
    const current = resolveKit(fresh.config, approved)
    if (!current || current.kitHash !== state.kitHash) return response(409, 'Library changed')
    if (
      !eligible(scope) ||
      !live(current) ||
      !current.acceptOrders ||
      current.project + '/' + current.mode + '/' + current.release !== scope
    )
      return response(409)
    if (
      JSON.stringify(current.theme) !== JSON.stringify(state.theme) ||
      JSON.stringify(current.library) !== JSON.stringify(state.library) ||
      current.payload !== state.payload
    )
      return response(409)
    if (spec.confirmation) {
      const review = reviewOrder(
        secret,
        spec,
        state,
        scope,
        submission,
        values,
        confirmation,
        browserProof
      )
      if (review) return review
    }
    if (state.mode === 'published' && !store.immediate(scope, current.payload, values, submission))
      return response(409, 'Order has already changed')
    return response(
      200,
      state.mode === 'published' ? (spec.confirmation?.receipt ?? 'Order accepted') : 'Preview only'
    )
  }
  return {
    fetch: async (request) => {
      try {
        return await handle(request)
      } catch {
        return response(503, 'Unavailable')
      }
    },
    close: () => db.close()
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const [config, plan, file] = process.argv.slice(2)
  if (!file) throw new Error('bun mglabs/forms.mjs config.json form.json orders.sqlite')
  const port = Number(process.env.MGLABS_FORM_PORT ?? 18234)
  const host = process.env.MGLABS_FORM_HOST ?? '127.0.0.1:' + port
  const endpoint = hosting(port, host)
  const service = forms(
    file,
    plan === '--combined'
      ? () => JSON.parse(readFileSync(config, 'utf8'))
      : () => ({
          config: JSON.parse(readFileSync(config, 'utf8')),
          plan: JSON.parse(readFileSync(plan, 'utf8'))
        }),
    { env: process.env },
    endpoint.origin,
    process.env.MGLABS_FORM_KIT
      ? () => readFileSync(process.env.MGLABS_FORM_KIT, 'utf8')
      : undefined
  )
  Bun.serve({ ...endpoint.server, maxRequestBodySize: 20000, fetch: service.fetch })
}
