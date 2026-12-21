import { toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { parseWidget } from './inspector-widget'

const builtIn = JSON.stringify([
  {
    id: 'typography',
    name: 'Typography',
    manifest: {
      version: 1,
      permission: 'inspect.selection',
      fields: ['font-family', 'font-size', 'line-height', 'color']
    }
  },
  {
    id: 'layout',
    name: 'Layout',
    manifest: {
      version: 1,
      permission: 'inspect.selection',
      fields: ['display', 'flex-direction', 'padding', 'gap']
    }
  }
])
const idSchema = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,47}$/))
const itemSchema = v.strictObject({
  id: idSchema,
  name: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(60)),
  revision: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  manifest: v.unknown()
})
export function catalog(raw: string = builtIn) {
  const items = v.parse(
    v.pipe(v.string(), v.maxLength(100000), v.parseJson(), v.array(itemSchema), v.maxLength(50)),
    raw
  )
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Duplicate widget')
  return items.map(({ id, name, manifest, revision }) => ({
    ...(revision ? { revision } : {}),
    id,
    name,
    manifest: parseWidget(JSON.stringify(manifest))
  }))
}
type Catalog = ReturnType<typeof catalog>
/** The workspace revision grants access. The operator separately approves the code and revision. */
export function approvedTeamWidget(items: Catalog, team: { name: string; content: string }) {
  try {
    const value = parseWidget(team.content)
    return items.some(
      (item) =>
        item.revision !== undefined &&
        item.id + '@' + item.revision === team.name &&
        item.manifest === value
    )
  } catch {
    return false
  }
}
export function subscriptions(items: Catalog, stored: string | null) {
  const consent = v.strictObject({
    id: idSchema,
    revision: v.optional(v.number()),
    manifest: v.pipe(v.string(), v.maxLength(2048))
  })
  const approved = v.parse(
    v.pipe(v.string(), v.maxLength(150000), v.parseJson(), v.array(consent), v.maxLength(50)),
    stored ?? '[]'
  )
  return items.filter((item) =>
    approved.some(
      (a) => a.id === item.id && a.revision === item.revision && a.manifest === item.manifest
    )
  )
}
export function updateSubscription(
  items: Catalog,
  stored: string | null,
  id: string,
  install: boolean
) {
  if (!items.some((i) => i.id === id)) throw new Error('Unknown extension')
  const before = subscriptions(items, stored)
  return JSON.stringify(
    items
      .filter((item) => (item.id === id ? install : before.includes(item)))
      .map(({ id, manifest, revision }) => ({ id, manifest, revision }))
  )
}

const envelopeSchema = v.strictObject({
  payload: v.pipe(v.string(), v.maxLength(100000)),
  signature: v.pipe(v.string(), v.maxLength(128))
})
/** The public key and withdrawn releases are set by the operator, separately from the catalog. */
export async function verifiedCatalog(raw: string, publicKey: string, withdrawn: string) {
  const envelope = v.parse(
    v.pipe(v.string(), v.maxLength(210000), v.parseJson(), envelopeSchema),
    raw
  )
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(toUint8Array(publicKey)),
    'Ed25519',
    false,
    ['verify']
  )
  if (
    !(await crypto.subtle.verify(
      'Ed25519',
      key,
      new Uint8Array(toUint8Array(envelope.signature)),
      new TextEncoder().encode(envelope.payload)
    ))
  )
    throw new Error('Invalid catalog signature')
  const removed = new Set(
    v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.array(v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,47}@[1-9][0-9]*$/)))
      ),
      withdrawn
    )
  )
  const items = catalog(envelope.payload)
  if (items.some((i) => !i.revision)) throw new Error('Missing package revision')
  return items.filter((i) => !removed.has(i.id + '@' + i.revision))
}
