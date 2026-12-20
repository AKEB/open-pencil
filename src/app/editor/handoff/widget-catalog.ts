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
  manifest: v.unknown()
})
export function catalog(raw: string = builtIn) {
  const items = v.parse(
    v.pipe(v.string(), v.maxLength(100000), v.parseJson(), v.array(itemSchema), v.maxLength(50)),
    raw
  )
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Duplicate widget')
  return items.map(({ id, name, manifest }) => ({
    id,
    name,
    manifest: parseWidget(JSON.stringify(manifest))
  }))
}
type Catalog = ReturnType<typeof catalog>
export function subscriptions(items: Catalog, stored: string | null) {
  const consent = v.strictObject({ id: idSchema, manifest: v.pipe(v.string(), v.maxLength(2048)) })
  const approved = v.parse(
    v.pipe(v.string(), v.maxLength(150000), v.parseJson(), v.array(consent), v.maxLength(50)),
    stored ?? '[]'
  )
  return items.filter((item) =>
    approved.some((a) => a.id === item.id && a.manifest === item.manifest)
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
      .map(({ id, manifest }) => ({ id, manifest }))
  )
}
