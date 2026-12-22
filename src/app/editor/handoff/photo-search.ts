import type { SceneGraph } from '@open-pencil/scene-graph'

import { paintKind } from './retouch'

const SIDE = 24
type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>
export function thumbnail(image: Pixels, mask?: Uint8ClampedArray) {
  let x0 = image.width,
    y0 = image.height,
    x1 = -1,
    y1 = -1
  if (mask) {
    for (let i = 0; i < image.width * image.height; i++) {
      if (!mask[i * 4 + 3]) continue
      const x = i % image.width,
        y = Math.floor(i / image.width)
      x0 = Math.min(x, x0)
      y0 = Math.min(y, y0)
      x1 = Math.max(x, x1)
      y1 = Math.max(y, y1)
    }
    if (x1 < 0) throw new Error('Empty patch')
  } else {
    x0 = 0
    y0 = 0
    x1 = image.width - 1
    y1 = image.height - 1
  }
  return sample(image, x0, y0, x1 - x0 + 1, y1 - y0 + 1, SIDE)
}
function sample(image: Pixels, x: number, y: number, width: number, height: number, size: number) {
  const bytes = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const col = x + Math.floor((((i % size) + 0.5) * width) / size)
    const row = y + Math.floor(((Math.floor(i / size) + 0.5) * height) / size)
    const k = (col + row * image.width) * 4
    const alpha = image.data[k + 3]
    for (let c = 0; c < 3; c++) bytes[i * 4 + c] = (image.data[k + c] * alpha) / 255
    bytes[i * 4 + 3] = alpha
  }
  return bytes
}
// Compare a small crop against overlapping tiles at three scales, keeping the
// best local match. Hidden RGB under transparent pixels must not affect rank.
export function similarity(query: Uint8ClampedArray, candidate: Pixels) {
  let best = Infinity
  for (const side of [48, 32, 16]) {
    for (let y = 0; y <= 48 - side; y += 8)
      for (let x = 0; x <= 48 - side; x += 8) {
        const tile = sample(candidate, x, y, side, side, SIDE)
        let sum = 0
        for (let i = 0; i < query.length && sum < best; i++) sum += Math.abs(tile[i] - query[i])
        best = Math.min(best, sum)
      }
  }
  return Math.round(100 * (1 - best / (255 * query.length)))
}
export function searchablePhotos(graph: SceneGraph, page: string, excluded?: string) {
  const result = new Map<string, string>()
  for (const n of graph.getAllNodes()) {
    const key = n.fills[0]?.imageHash
    if (!key || n.id === excluded || result.has(key) || !graph.images.has(key)) continue
    if (paintKind(graph, page, n.id) === 'photo') result.set(key, n.id)
    if (result.size === 48) break
  }
  return result
}

export function teamPhotoAccess(access: { permission: string; sources: string[] }) {
  return (
    access.permission === 'edit' && access.sources.some((s) => s === 'workspace' || s === 'owner')
  )
}
interface Project {
  graph: SceneGraph
  page: string
  grant: () => Promise<boolean>
  active?: () => boolean
  excluded?: string
}
export async function findPhotos(
  project: Project,
  pattern: Uint8ClampedArray,
  decode: (data: Uint8Array) => Promise<Pixels>
) {
  const { graph, page, grant, active, excluded } = project
  const found: { id: string; hash: string; score: number }[] = []
  if (!(await grant().catch(() => false))) return []
  for (const [hash, id] of searchablePhotos(graph, page, excluded)) {
    if (active && !active()) return []
    const data = graph.images.get(hash)
    if (!data) continue
    try {
      const score = similarity(pattern, await decode(data))
      if (score >= 86) found.push({ id, hash, score })
    } catch {
      continue
    }
  }
  if (!(await grant().catch(() => false))) return []
  return found.filter(
    (item) =>
      paintKind(graph, page, item.id) === 'photo' &&
      graph.getNode(item.id)?.fills[0]?.imageHash === item.hash
  )
}

// Re-check earlier projects after scanning later ones, before displaying a single match.
export async function rankedPhotos<
  T extends { tab: string; score: number; grant: () => Promise<boolean>; active: () => boolean }
>(found: T[]) {
  const tabs = new Map(found.map((item) => [item.tab, item.grant]))
  const denied = new Set<string>()
  await Promise.all(
    Array.from(tabs, async ([tab, grant]) => {
      if (!(await grant().catch(() => false))) denied.add(tab)
    })
  )
  return found
    .filter((item) => !denied.has(item.tab) && item.active())
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
}
