import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './plugin-field'
const dimensionSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(4096))
const specSchema = v.strictObject({
  slot: v.picklist([320, 768, 1440]),
  width: dimensionSchema,
  height: dimensionSchema,
  viewport: v.picklist(['auto', 'device', 'swap']),
  textScale: v.picklist([1, 1.25, 1.5, 2]),
  target: v.pipe(v.string(), v.minLength(1), v.maxLength(160))
})
const devicesSchema = v.pipe(v.array(specSchema), v.maxLength(3))
export function devices(n: SceneNode) {
  const r = v.safeParse(
    v.pipe(v.string(), v.maxLength(4096), v.parseJson(), devicesSchema),
    field(n, 'devicePreviews')
  )
  return r.success ? r.output : []
}
export function saveDevice(n: SceneNode, raw: unknown) {
  const spec = v.parse(specSchema, raw)
  const list = devices(n).filter((item) => item.slot !== spec.slot)
  const data = n.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'devicePreviews'
  )
  data.push({
    pluginId: 'mglabs-handoff',
    key: 'devicePreviews',
    value: JSON.stringify([...list, spec])
  })
  return data
}
