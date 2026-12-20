import { fromUint8Array, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './plugin-field'

const audioSchema = v.pipe(
  v.string(),
  v.maxLength(1400000),
  v.parseJson(),
  v.strictObject({
    data: v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]+={0,2}$/)),
    trim: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3600000))),
    length: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(30000))),
    offset: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(29999)),
    volume: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100))
  })
)
export function checkPCM(header: DataView) {
  if (
    header.byteLength < 44 ||
    header.getUint32(0) !== 0x52494646 ||
    header.getUint32(8) !== 0x57415645 ||
    header.getUint32(12) !== 0x666d7420 ||
    header.getUint16(20, true) !== 1
  )
    throw new Error('Expected PCM WAV')
}
export function readSoundtrack(node: SceneNode) {
  const result = v.safeParse(audioSchema, field(node, 'soundtrack'))
  if (!result.success) return undefined
  const { data, ...settings } = result.output
  try {
    if (data.length % 4) return undefined
    const bytes = toUint8Array(data)
    if (bytes.length > 1048576) return undefined
    checkPCM(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    return { bytes, ...settings }
  } catch {
    return undefined
  }
}
export function writeSoundtrack(
  node: SceneNode,
  clip?: Cue & { bytes: Uint8Array; volume: number }
) {
  const list = node.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'soundtrack'
  )
  if (!clip) return list
  const { bytes, offset, volume, trim, length } = clip
  if (bytes.length > 1048576) throw new Error('Soundtrack exceeds 1 MiB')
  checkPCM(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const value = JSON.stringify({ data: fromUint8Array(bytes), offset, volume, trim, length })
  v.parse(audioSchema, value)
  return [...list, { pluginId: 'mglabs-handoff', key: 'soundtrack', value }]
}

export type Cue = { offset: number; trim?: number; length?: number }
/** Intersect the original clip, the edit and the current playback position in milliseconds. */
export function cueWindow(
  { offset, trim = 0, length = 0 }: Cue,
  source: number,
  duration: number,
  position: number
) {
  if (
    ![offset, trim, length, source, duration, position].every(
      (n) => Number.isFinite(n) && n >= 0
    ) ||
    trim >= source ||
    offset >= duration
  )
    throw new Error('Invalid cue')
  const start = trim + Math.max(0, position - offset)
  const end = Math.min(source, trim + (length || source), trim + duration - offset)
  if (end <= start) return null
  return { delay: Math.max(offset - position, 0), start, length: end - start }
}
