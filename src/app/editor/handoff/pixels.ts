/** Mark nearby matches as possible shifts, never as confirmed layout changes. */
export function pixelDiff(
  design: Uint8ClampedArray,
  shot: Uint8ClampedArray,
  width: number,
  tolerance: number
) {
  const result = design.slice()
  let shifted = 0,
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
    let near = false
    for (const d of [-1, 1, -2, 2]) {
      if (
        (x + d >= 0 && x + d < width && same(i, i + d * 4)) ||
        (i + d * width * 4 >= 0 && i + d * width * 4 < design.length && same(i, i + d * width * 4))
      ) {
        near = true
        break
      }
    }
    if (near) shifted++
    else changed++
    result.set(near ? [251, 165, 25, 255] : [239, 44, 114, 255], i)
  }
  return { result, shifted, changed }
}

type Region = { name: string; x: number; y: number; width: number; height: number }
export function layerDifferences(
  design: Uint8ClampedArray,
  shot: Uint8ClampedArray,
  width: number,
  tolerance: number,
  regions: Region[]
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
  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x)),
      x1 = Math.min(width, Math.ceil(region.x + region.width))
    const y0 = Math.max(0, Math.floor(region.y)),
      y1 = Math.min(height, Math.ceil(region.y + region.height))
    if (x1 <= x0 || y1 <= y0) continue
    budget -= (x1 - x0) * (y1 - y0)
    if (budget < 0) break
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
          .map(
            (data) =>
              '#' +
              Array.from(data.subarray(sample, sample + 4), (v) =>
                v.toString(16).padStart(2, '0')
              ).join('')
          )
          .join(' → '),
        count,
        x0,
        x1,
        y0,
        y1,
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
    for (let dy = -8; dy <= 8; dy++)
      for (let dx = -8; dx <= 8; dx++) {
        if (!dx && !dy) continue
        const error = score(dx, dy)
        if (error < best) {
          second = best
          best = error
          offset = [dx, dy]
        } else second = Math.min(error, second)
      }
    if (base >= 6 && best < base * 0.25 && best < second * 0.9) item.offset = offset
  }
  return changes.slice(0, 12)
}
