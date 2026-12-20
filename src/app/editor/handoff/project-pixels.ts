import { parseDataURL } from '@open-pencil/scene-graph/images'

import { canvas2D, savePNG } from './photo-bitmap'
import { cardStyle, type Pose } from './projection'

// Invert the planar perspective in cardStyle. Sample premultiplied pixels to preserve soft mask edges.
export function warp(source: ImageData, pose: Pose) {
  cardStyle(pose)
  const { width: w, height: h, data } = source
  const rx = (pose.x * Math.PI) / 180,
    ry = (pose.y * Math.PI) / 180,
    rz = (pose.z * Math.PI) / 180
  const sx = Math.sin(rx),
    sy = Math.sin(ry),
    sz = Math.sin(rz),
    cx = Math.cos(rx),
    cy = Math.cos(ry),
    cz = Math.cos(rz)
  const ox = (pose.pivotX * w) / 100,
    oy = (pose.pivotY * h) / 100
  const a = cz * cy,
    b = cz * sy * sx - sz * cx,
    c = sz * cy,
    d = sz * sy * sx + cz * cx
  const e = sy / (w * pose.depth),
    f = (-cy * sx) / (w * pose.depth)
  const corners = [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h]
  ].map(([x, y]) => {
    const u = x - ox,
      v = y - oy,
      k = 1 + e * u + f * v
    if (k < 0.05) throw new Error('Plane intersects camera')
    return { x: (a * u + b * v) / k, y: (c * u + d * v) / k }
  })
  const left = corners.reduce((v, p) => Math.min(v, p.x), corners[0].x),
    top = corners.reduce((v, p) => Math.min(v, p.y), corners[0].y)
  const width = Math.ceil(corners.reduce((v, p) => Math.max(v, p.x), corners[0].x) - left)
  const height = Math.ceil(corners.reduce((v, p) => Math.max(v, p.y), corners[0].y) - top)
  if (width * height > 8000000 || Math.max(width, height) > 8192)
    throw new Error('Projection too large')
  const result = new ImageData(width, height)
  for (let j = 0; j < height; j++) {
    const y = j + 0.5 + top
    for (let i = 0; i < width; i++) {
      const x = i + 0.5 + left
      const det = (a - x * e) * (d - y * f) - (b - x * f) * (c - y * e)
      const u = (d * x - b * y) / det + ox,
        v = (a * y - c * x) / det + oy
      if (u >= 0 && v >= 0 && u < w && v < h)
        sample(data, w, h, u - 0.5, v - 0.5, result.data, 4 * (j * width + i))
    }
  }
  return result
}
function sample(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  k: number
) {
  let alpha = 0,
    r = 0,
    g = 0,
    b = 0
  const l = Math.floor(x),
    t = Math.floor(y)
  for (let j = t; j <= t + 1; j++)
    for (let i = l; i <= l + 1; i++) {
      const index = 4 * (Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i)))
      const coverage = (1 - Math.abs(i - x)) * (1 - Math.abs(j - y)) * data[index + 3]
      alpha += coverage
      r += coverage * data[index]
      g += coverage * data[index + 1]
      b += coverage * data[index + 2]
    }
  if (alpha) {
    out[k] = r / alpha
    out[k + 1] = g / alpha
    out[k + 2] = b / alpha
    out[k + 3] = alpha
  }
}
export async function cardPNG(url: string, pose: Pose) {
  if (parseDataURL(url)?.mimeType !== 'image/png') throw new Error('Unknown preview')
  const img = new Image()
  img.src = url
  await img.decode()
  if (img.width * img.height > 8000000) throw new Error('Large image')
  const ctx = canvas2D()
  ctx.canvas.width = img.width
  ctx.canvas.height = img.height
  ctx.drawImage(img, 0, 0)
  const pixels = warp(ctx.getImageData(0, 0, img.width, img.height), pose)
  ctx.canvas.width = pixels.width
  ctx.canvas.height = pixels.height
  ctx.putImageData(pixels, 0, 0)
  return savePNG(ctx.canvas)
}
