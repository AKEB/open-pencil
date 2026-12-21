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

/** Mix aligned canonical PCM16 WAV inputs once, so preview, sharing and both encoders hear the same samples. */
export function mixTracks(inputs: ArrayBuffer[]) {
  if (
    inputs.length < 2 ||
    inputs.length > 8 ||
    inputs.reduce((sum, data) => sum + data.byteLength, 0) > 16777216
  )
    throw new Error('Choose 2–8 WAV tracks up to 16 MiB total')
  const tracks = inputs.map((buffer) => {
    const view = new DataView(buffer)
    checkPCM(view)
    const channels = view.getUint16(22, true)
    const rate = view.getUint32(24, true)
    if (
      ![1, 2].includes(channels) ||
      !rate ||
      rate > 192000 ||
      view.getUint32(12, true) !== 0x20746d66 ||
      view.getUint32(16, true) !== 16 ||
      view.getUint16(34, true) !== 16 ||
      view.getUint32(36) !== 0x64617461 ||
      view.getUint32(40, true) !== buffer.byteLength - 44 ||
      buffer.byteLength === 44 ||
      (buffer.byteLength - 44) % (2 * channels)
    )
      throw new Error('Expected PCM16 WAV with a standard header')
    return { view, channels, rate }
  })
  const first = tracks[0]
  if (tracks.some((t) => t.rate !== first.rate || t.channels !== first.channels))
    throw new Error('Match sample rates and channels')
  const size = tracks.reduce((max, t) => Math.max(max, t.view.byteLength), 0)
  const output = new Uint8Array(size)
  output.set(new Uint8Array(inputs[0], 0, 44))
  const view = new DataView(output.buffer)
  view.setUint32(4, size - 8, true)
  view.setUint32(40, size - 44, true)
  for (let i = 44; i < size; i += 2) {
    let total = 0
    for (const track of tracks) if (i < track.view.byteLength) total += track.view.getInt16(i, true)
    view.setInt16(i, Math.round(total / tracks.length), true)
  }
  return output
}
