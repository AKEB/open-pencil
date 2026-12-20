// Least squares on visible samples along the edge of the selection. Do not
// extrapolate a plane across a textured boundary, or learn from hidden RGB.
export function trainSurface(source: Uint8ClampedArray, width: number) {
  let weight = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    yy = 0
  const channels = Array.from({ length: 3 }, () => ({ sum: 0, u: 0, v: 0, squares: 0 }))
  return {
    observe(i: number) {
      const alpha = source[i * 4 + 3] / 255
      if (!alpha) return
      const u = i % width,
        v = Math.floor(i / width)
      weight += alpha
      x += alpha * u
      y += alpha * v
      xx += alpha * u * u
      xy += alpha * u * v
      yy += alpha * v * v
      for (const [c, stats] of channels.entries()) {
        const z = source[i * 4 + c]
        stats.sum += alpha * z
        stats.u += alpha * u * z
        stats.v += alpha * v * z
        stats.squares += alpha * z * z
      }
    },
    fit(): ((pixels: Uint8ClampedArray, i: number) => void) | undefined {
      if (weight < 6) return undefined
      const a = xx - (x * x) / weight,
        b = xy - (x * y) / weight,
        d = yy - (y * y) / weight
      const det = a * d - b * b
      if (det < 1e-6) return undefined
      const planes = channels.map((stats) => {
        const mean = stats.sum / weight
        const u = stats.u - x * mean,
          v = stats.v - y * mean
        const dx = (d * u - b * v) / det,
          dy = (a * v - b * u) / det
        const variance = (stats.squares - mean * stats.sum - dx * u - dy * v) / weight
        return { dx, dy, mean, variance }
      })
      if (planes.some((p) => p.variance > 36)) return undefined
      return (pixels: Uint8ClampedArray, i: number) => {
        const u = (i % width) - x / weight,
          v = Math.floor(i / width) - y / weight
        for (const [c, p] of planes.entries()) pixels[4 * i + c] = p.mean + p.dx * u + p.dy * v
      }
    }
  }
}
