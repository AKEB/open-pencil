import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { validCaptions } from './captions'
import { field } from './measure'
const payloadSchema = v.pipe(
  v.string(),
  v.maxLength(1500000),
  v.parseJson(),
  v.strictObject({
    data: v.pipe(
      v.string(),
      v.regex(/^data:(?:video\/(?:mp4|webm)|audio\/(?:mpeg|ogg|wav));base64,[a-zA-Z0-9+/]+=*$/)
    ),
    captions: v.optional(v.pipe(v.string(), v.maxLength(16384), v.check(validCaptions))),
    loop: v.optional(v.boolean()),
    target: v.pipe(v.string(), v.maxLength(128)),
    cue: v.pipe(v.number(), v.finite(), v.minValue(0))
  })
)
export function mediaClip(node: SceneNode) {
  const result = v.safeParse(payloadSchema, field(node, 'media'))
  return result.success ? result.output : undefined
}
export function mediaEntry(node: SceneNode, value?: string) {
  const entries = node.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'media'
  )
  if (value !== undefined) {
    v.parse(payloadSchema, value)
    entries.push({ pluginId: 'mglabs-handoff', key: 'media', value })
  }
  return entries
}
export function playbackCue(cue: number) {
  let fired = false
  return (time: number, ended = false) => {
    if (fired || !((ended && cue === 0) || (cue > 0 && time >= cue))) return false
    fired = true
    return true
  }
}
