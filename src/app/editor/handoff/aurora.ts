import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  createShaderPaint,
  shaderPresetKey,
  withShaderPaints
} from '@open-pencil/scene-graph/shaders'

import { canvas2D, savePNG } from './photo-bitmap'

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

export function staticAurora(source: string, { width, height }: { width: number; height: number }) {
  const { colorA, colorB, colorC, balance, waviness } = v.parse(auroraSchema, source)
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > 4096
  )
    throw new Error('Invalid preview size')
  const ctx = canvas2D()
  ctx.canvas.width = width
  ctx.canvas.height = height
  for (let x = 0; x < width; x++) {
    const dy = height * (waviness / 400) * Math.sin((x / width) * Math.PI * 3)
    const gradient = ctx.createLinearGradient(0, dy, 0, height + dy)
    gradient.addColorStop(0, colorA)
    gradient.addColorStop(balance / 100, colorB)
    gradient.addColorStop(1, colorC)
    ctx.fillStyle = gradient
    ctx.fillRect(x, 0, 1, height)
  }
  return savePNG(ctx.canvas)
}

export async function adapterAvailable(environment: object) {
  try {
    const gpu: unknown = Reflect.get(environment, 'gpu')
    if (typeof gpu !== 'object' || gpu === null) return false
    const request: unknown = Reflect.get(gpu, 'requestAdapter')
    if (typeof request !== 'function') return false
    const adapter: unknown = await Reflect.apply(request, gpu, [])
    return !!adapter
  } catch {
    return false
  }
}
