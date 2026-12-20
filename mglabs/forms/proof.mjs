import { createHmac, timingSafeEqual } from 'node:crypto'

// For native HTML navigation with no-referrer. Require same-origin Fetch Metadata
// and a short-lived proof bound to this browser, site, release and submission.
const FORM_TTL_MS = 30 * 60 * 1000
function cookie(request) {
  const secure = request.url.startsWith('https:')
  const name = secure ? '__Host-pilot-form' : 'pilot-form'
  const data = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c.startsWith(name + '='))
  const id = data.length === 1 ? data[0].slice(name.length + 1) : ''
  return { name, secure, id: /^[a-f0-9-]{36}$/.test(id) ? id : '' }
}
function signature(secret, origin, scope, id, submission, until) {
  return createHmac('sha256', secret)
    .update(JSON.stringify(['form-browser', origin, scope, id, submission, until]))
    .digest('hex')
}
export function issueFormProof(request, secret, scope, submission) {
  if (request.headers.get('sec-fetch-mode') !== 'navigate') return {}
  const session = cookie(request)
  const id = session.id || crypto.randomUUID()
  const until = String(Date.now() + FORM_TTL_MS)
  const proof =
    until + '.' + signature(secret, new URL(request.url).origin, scope, id, submission, until)
  const header =
    session.name +
    '=' +
    id +
    '; Path=/; HttpOnly; SameSite=Strict' +
    (session.secure ? '; Secure' : '')
  return { header, proof }
}
export function proofField(proof) {
  return proof ? '<input type="hidden" name="browserProof" value="' + proof + '">' : ''
}
export function authorizeForm(req, body, secret, origin, scope) {
  const from = req.headers.get('origin')
  if (from !== origin && from !== 'null') return false
  const proof = body.get('browserProof')
  if (!proof) return from === origin
  if (
    req.headers.get('sec-fetch-site') !== 'same-origin' ||
    req.headers.get('sec-fetch-mode') !== 'navigate' ||
    body.getAll('browserProof').length !== 1
  )
    return false
  const session = cookie(req)
  const [until, mac] = proof.split('.')
  if (!session.id || !/^\d{13}\.[a-f0-9]{64}$/.test(proof) || Number(until) <= Date.now())
    return false
  const expected = signature(secret, origin, scope, session.id, body.get('submission'), until)
  return timingSafeEqual(Buffer.from(mac), Buffer.from(expected))
}
