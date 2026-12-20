import { imageHeader } from '@open-pencil/scene-graph/images'

import { PHOTO_LIMIT } from './heal'

export function canvas2D(canvas = document.createElement('canvas')) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Missing canvas')
  return ctx
}
export async function bitmap(bytes: Uint8Array, size?: number) {
  const info = imageHeader(bytes)
  if (
    !info ||
    !['image/png', 'image/jpeg'].includes(info.type) ||
    info.width * info.height > PHOTO_LIMIT ||
    bytes.length > 16 * 1024 * 1024
  )
    throw new Error('Unsupported photo')
  const data = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: info.type }))
  try {
    const ctx = canvas2D()
    ctx.canvas.width = size ?? data.width
    ctx.canvas.height = size ?? data.height
    ctx.drawImage(data, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  } finally {
    data.close()
  }
}
export async function savePNG(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png')
  })
  if (!blob) throw new Error('Missing PNG')
  return new Uint8Array(await blob.arrayBuffer())
}
