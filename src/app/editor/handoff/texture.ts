// Exemplar inpainting for repeated textures. Select a nearby, non-overlapping
// patch using only the visible collar of the mask. Bound both search and scoring.
export function matchTexture(
  pixels: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  edge: Int32Array
): ((out: Uint8ClampedArray, i: number) => void) | undefined {
  const height = mask.length / width
  let left = width,
    right = 0,
    top = height,
    bottom = 0
  const samples = new Set<number>()
  const step = Math.max(1, Math.ceil(edge.length / 64))
  for (const [k, i] of edge.entries()) {
    const x = i % width,
      y = Math.floor(i / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    if (k % step) continue
    for (const j of [i - width, i + width, x ? i - 1 : -1, x + 1 < width ? i + 1 : -1]) {
      if (!mask[j] && pixels[j * 4 + 3] === 255) samples.add(j)
    }
  }
  if (samples.size < 12) return undefined
  const dx = right - left + 1,
    dy = bottom - top + 1
  const source = Array.from(samples)
  function score(x: number, y: number) {
    let cost = 0
    for (const i of source) {
      const j = i + x + y * width
      if (mask[j] || pixels[j * 4 + 3] !== 255) return Infinity
      for (let c = 0; c < 3; c++) cost += Math.abs(pixels[i * 4 + c] - pixels[j * 4 + c])
    }
    return cost / (3 * source.length)
  }
  let best = 4,
    offset = 0
  for (let a = 1; a <= 32; a++)
    for (let b = -8; b <= 8; b++) {
      const u = dx + a,
        v = dy + a
      for (const [x, y] of [
        [u, b],
        [-u, b],
        [b, v],
        [b, -v]
      ]) {
        if (left + x < 1 || right + x >= width - 1 || top + y < 1 || bottom + y >= height - 1)
          continue
        const cost = score(x, y)
        if (cost < best) {
          best = cost
          offset = x + y * width
        }
      }
    }
  if (!offset) return undefined
  return (out, i) => {
    const j = i + offset
    if (mask[j] || pixels[j * 4 + 3] !== 255) return
    for (let c = 0; c < 3; c++) out[i * 4 + c] = pixels[j * 4 + c]
  }
}
