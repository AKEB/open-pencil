import { bytesToHex } from '@noble/hashes/utils.js'

import type { Rect } from '@open-pencil/scene-graph/primitives'

/** Mark nearby matches as possible shifts, never as confirmed layout changes. */
export function pixelDiff(
  design: Uint8ClampedArray,
  shot: Uint8ClampedArray,
  width: number,
  tolerance: number
) {
  const result = design.slice()
  let shifted = 0,
    uncertain = 0,
    changed = 0
  const same = (i: number, j: number) => {
    for (let k = 0; k < 4; k++) if (Math.abs(design[i + k] - shot[j + k]) > tolerance) return false
    return true
  }
  for (let i = 0; i < design.length; i += 4) {
    if (same(i, i)) {
      result[i + 3] = 90
      continue
    }
    const x = (i / 4) % width
    // A partially covered edge can differ without a displaced shape.
    if (
      design[i + 3] !== shot[i + 3] &&
      [design[i + 3], shot[i + 3]].some((alpha) => alpha > 0 && alpha < 255) &&
      [0, 1, 2].every((k) => Math.abs(design[i + k] - shot[i + k]) <= tolerance)
    ) {
      uncertain++
      result.set([75, 150, 240, 255], i)
      continue
    }
    const near = matchesNearby(i, x)
    if (near) shifted++
    else changed++
    result.set(near ? [251, 165, 25, 255] : [239, 44, 114, 255], i)
  }
  function matchesNearby(i: number, x: number) {
    let near = false,
      reverse = false
    for (const d of [-1, 1, -2, 2]) {
      if (
        (x + d >= 0 && x + d < width && same(i + d * 4, i)) ||
        (i + d * width * 4 >= 0 && i + d * width * 4 < design.length && same(i + d * width * 4, i))
      )
        reverse = true
      if (
        (x + d >= 0 && x + d < width && same(i, i + d * 4)) ||
        (i + d * width * 4 >= 0 && i + d * width * 4 < design.length && same(i, i + d * width * 4))
      ) {
        near = true
      }
    }
    return near && reverse
  }
  return { result, shifted, changed, uncertain }
}

function convincing(base: number, best: number, second: number) {
  return base >= 6 && best < base * 0.25 && best < second * 0.9
}

// A focused comparison uses the union of the selected layer bounds, including overlaps only once.
export function focusRegions(
  design: Uint8ClampedArray,
  shot: Uint8ClampedArray,
  width: number,
  regions: Region[]
) {
  const pixels = width > 0 ? design.length / 4 : 0
  if (!Number.isInteger(width) || !pixels || pixels % width !== 0 || design.length !== shot.length)
    throw new Error('Invalid frame')
  const height = pixels / width
  const mask = new Uint8Array(pixels)
  let remaining = 12000000
  for (const region of regions) {
    const left = Math.max(0, Math.floor(region.x)),
      right = Math.min(width, Math.ceil(region.x + region.width))
    const top = Math.max(0, Math.floor(region.y)),
      bottom = Math.min(height, Math.ceil(region.y + region.height))
    if (right <= left || bottom <= top) continue
    remaining -= (right - left) * (bottom - top)
    if (remaining < 0) throw new Error('Selection too large')
    for (let y = top; y < bottom; y++) mask.fill(1, y * width + left, y * width + right)
  }
  const data = design.slice()
  let compared = 0
  for (let i = 0; i < pixels; i++) {
    if (!mask[i]) continue
    compared++
    const j = i * 4
    for (let c = 0; c < 4; c++) data[j + c] = shot[j + c]
  }
  return { data, compared }
}

type Region = Rect & { name: string }
export function compareRegions(
  design: Uint8ClampedArray,
  shot: Uint8ClampedArray,
  width: number,
  tolerance: number,
  regions: Region[],
  range: 8 | 16 = 8
) {
  const height = design.length / 4 / width
  function differs(x: number, y: number, dx: number, dy: number) {
    if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) return true
    const i = (y * width + x) * 4,
      j = i + (dy * width + dx) * 4
    for (let k = 0; k < 4; k++) if (Math.abs(design[i + k] - shot[j + k]) > tolerance) return true
    return false
  }
  const changes = []
  let budget = 12000000
  let processed = 0
  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x)),
      x1 = Math.min(width, Math.ceil(region.x + region.width))
    const y0 = Math.max(0, Math.floor(region.y)),
      y1 = Math.min(height, Math.ceil(region.y + region.height))
    if (x1 <= x0 || y1 <= y0) {
      processed++
      continue
    }
    budget -= (x1 - x0) * (y1 - y0)
    if (budget < 0) break
    processed++
    let count = 0,
      sample = -1
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        if (differs(x, y, 0, 0)) {
          count++
          if (sample < 0) sample = (y * width + x) * 4
        }
    if (count)
      changes.push({
        name: region.name,
        sample: [design, shot]
          .map((data) => '#' + bytesToHex(new Uint8Array(data.subarray(sample, sample + 4))))
          .join(' → '),
        count,
        x0,
        x1,
        y0,
        y1,
        outOfRange: false,
        offset: undefined as number[] | undefined
      })
  }
  changes.sort((a, b) => b.count - a.count)
  // Sample a border outside the layer as well. Reject ambiguous matches and small improvements.
  for (const item of changes.slice(0, 12)) {
    const { x0, x1, y0, y1 } = item
    const stride = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0 + 6) * (y1 - y0 + 6)) / 1500)))
    function score(dx: number, dy: number) {
      let misses = 0
      for (let y = Math.max(0, y0 - 3); y < Math.min(height, y1 + 3); y += stride)
        for (let x = Math.max(0, x0 - 3); x < Math.min(width, x1 + 3); x += stride)
          if (differs(x, y, dx, dy)) misses++
      return misses
    }
    const base = score(0, 0)
    let best = base,
      second = Infinity,
      offset
    // Include a guard pixel so an out-of-range shift isn't pinned to the limit.
    const guard = range + 1
    for (let dy = -guard; dy <= guard; dy++)
      for (let dx = -guard; dx <= guard; dx++) {
        if (!dx && !dy) continue
        const error = score(dx, dy)
        if (error < best) {
          second = best
          best = error
          offset = [dx, dy]
        } else second = Math.min(error, second)
      }
    if (offset && convincing(base, best, second)) {
      if (offset.some((d) => Math.abs(d) > range)) item.outOfRange = true
      else item.offset = offset
    }
  }
  return { items: changes.slice(0, 12), skipped: regions.length - processed, total: changes.length }
}
export function layerDifferences(...args: Parameters<typeof compareRegions>) {
  return compareRegions(...args).items
}
