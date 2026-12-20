import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  createShaderPaint,
  shaderPresetKey,
  withShaderPaints
} from '@open-pencil/scene-graph/shaders'

const hexSchema = v.pipe(v.string(), v.regex(/^#[\da-f]{6}$/i))
const percentSchema = v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(100))
const auroraSchema = v.pipe(
  v.string(),
  v.maxLength(500),
  v.parseJson(),
  v.strictObject({
    colorA: hexSchema,
    colorB: hexSchema,
    colorC: hexSchema,
    balance: percentSchema,
    waviness: percentSchema
  })
)
export const auroraExample =
  '{"colorA":"#a533f8","colorB":"#22ee88","colorC":"#1694e8","balance":50,"waviness":50}'
export function validateAurora(source: string) {
  return JSON.stringify(v.parse(auroraSchema, source))
}
export function auroraPreset(source: string) {
  return { components: [{ type: 'Aurora', props: v.parse(auroraSchema, source) }] }
}
export function applyAurora(node: SceneNode, source: string) {
  const preset = auroraPreset(source)
  const { paint, shader } = createShaderPaint(preset)
  const first = node.fills[0]
  const fills = [{ ...paint, color: first.color, visible: first.visible, opacity: first.opacity }]
  const frame = { width: node.width, height: node.height, preset: shaderPresetKey(preset) }
  return {
    id: shader.image,
    patch: {
      fills,
      pluginData: withShaderPaints(node, [...fills, ...node.strokes], [{ ...shader, frame }])
    }
  }
}
