import { extractPageContext } from '@open-pencil/core/io'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { requireNode } from './require-node'
export type Rule = SceneNode['prototypeRules'][number]
export type Step = Rule['actions'][number]

export function externalLink(value: string | undefined) {
  try {
    const url = new URL(value ?? '')
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
      return url.href
  } catch {
    return undefined
  }
  return undefined
}

export function descendants(graph: SceneGraph, root: SceneNode) {
  const list: SceneNode[] = []
  function visit(n: SceneNode) {
    if (!n.visible || n.internalOnly) return
    list.push(n)
    for (const child of graph.getChildren(n.id)) visit(child)
  }
  visit(root)
  return list
}

export function instanceOf(graph: SceneGraph, n: SceneNode) {
  let node: SceneNode | undefined = n
  while (node && node.type !== 'INSTANCE') node = graph.getNode(node.parentId ?? '')
  return node
}

export function rulesFor(graph: SceneGraph, n: SceneNode): Rule[] {
  const local = (node: SceneNode): Rule[] => {
    const rules = Array.isArray(node.prototypeRules) ? node.prototypeRules.slice() : []
    if (node.prototypeClick)
      rules.push({
        trigger: 'ON_CLICK',
        actions: [
          {
            kind: node.prototypeClick === 'back' ? 'BACK' : 'NAVIGATE',
            target: node.prototypeClick,
            ...node.prototypeMotion
          }
        ]
      })
    return rules
  }
  const rules = local(n)
  const owner = instanceOf(graph, n)
  if (!owner?.componentId) return rules
  let master = graph.getNode(owner.componentId)
  const path: number[] = []
  let child = n
  while (child !== owner) {
    const parent = graph.getNode(child.parentId ?? '')
    if (!parent) return rules
    path.unshift(parent.childIds.indexOf(child.id))
    child = parent
  }
  for (const i of path) master = master && graph.getNode(master.childIds[i])
  if (master)
    return rules.concat(local(master).filter((r) => !rules.some((x) => x.trigger === r.trigger)))
  return rules
}

export function allowsScroll(frame: SceneNode, axis: 'x' | 'y') {
  const mode = frame.prototypeScroll
  return !mode || mode === 'BOTH' || mode === (axis === 'x' ? 'HORIZONTAL' : 'VERTICAL')
}
export function scrollScene(
  graph: SceneGraph,
  frame: SceneNode,
  delta: number,
  offset: number,
  axis: 'x' | 'y' = 'y',
  origins = new Map<string, number>()
) {
  if (!allowsScroll(frame, axis)) return offset
  const size = axis === 'y' ? 'height' : 'width'
  const moving = graph.getChildren(frame.id).filter((n) => n.visible && !n.prototypeFixed)
  const origin = (n: SceneNode) => origins.get(n.id) ?? n[axis] + offset
  const max = moving.reduce((v, n) => Math.max(v, origin(n) + n[size] - frame[size]), 0)
  const next = Math.max(0, Math.min(max, offset + delta))
  if (next !== offset) {
    for (const n of moving) {
      const start = origin(n)
      origins.set(n.id, start)
      const sticky =
        axis === 'y' &&
        n.pluginData.some(
          (p) => p.pluginId === 'mglabs-handoff' && p.key === 'sticky' && p.value === '1'
        )
      n[axis] = sticky ? Math.max(0, start - next) : start - next
    }
    graph.clearAbsPosCache()
  }
  return next
}

export function sceneFor(graph: SceneGraph, page: string) {
  const scene = extractPageContext(graph, page, [page], { componentSets: true, shareTables: true })
  // Assignments replace variable records. Images and collection definitions stay read-only.
  scene.variables = new Map(graph.variables)
  return scene
}

function paths(g: SceneGraph, root: SceneNode) {
  const map = new Map<string, SceneNode>()
  function walk(node: SceneNode, path: string) {
    const counts = new Map<string, number>()
    for (const c of g.getChildren(node.id)) {
      if (map.size > 400) return
      if (!c.visible) continue
      const i = counts.get(c.name) ?? 0
      counts.set(c.name, i + 1)
      const key = path + JSON.stringify([c.name, i])
      map.set(key, c)
      walk(c, key)
    }
  }
  walk(root, '')
  return map
}

function sameClips(
  from: SceneNode,
  to: SceneNode,
  start: Map<string, SceneNode>,
  end: Map<string, SceneNode>
) {
  if (from.clipsContent !== to.clipsContent) return false
  for (const [key, node] of end) {
    const prior = start.get(key)
    if (prior && prior.clipsContent !== node.clipsContent) return false
  }
  return true
}

// Interpolate a private copy. Never change the session's hit-test graph while drawing a tween.
export function smartTween(
  g: SceneGraph,
  page: string,
  from: SceneNode,
  to: SceneNode,
  previous: SceneGraph = g
) {
  if (Math.min(from.width, from.height, to.width, to.height) <= 0) return undefined
  const start = paths(previous, from)
  const end = paths(g, to)
  if (!sameClips(from, to, start, end)) return undefined
  if (!canTween(start) || !canTween(end)) return undefined
  const entering: SceneNode[] = []
  const pairs: { a: SceneNode; b: SceneNode }[] = [{ a: from, b: to }]
  const parents = new Map([[from.id, to.id]])
  for (const [key, b] of end) {
    if (entering.some((n) => n.id === b.parentId)) continue
    const a = start.get(key)
    if (!a || parents.get(a.parentId ?? '') !== b.parentId || !compatible(a, b)) {
      if ([...parents.values()].includes(b.parentId ?? '')) entering.push(b)
      continue
    }
    parents.set(a.id, b.id)
    pairs.push({ a, b })
  }
  const departing = [...start.values()].filter(
    (n) => !parents.has(n.id) && parents.has(n.parentId ?? '')
  )
  if (previous !== g && departing.length) return undefined
  const copy = extractPageContext(g, page, [to.id, ...departing.map((n) => n.id)], {
    shareTables: true
  })
  for (const node of departing) {
    const parent = parents.get(node.parentId ?? '')
    if (!parent) return undefined
    copy.reparentNode(node.id, parent)
    const ghost = requireNode(copy, node.id)
    ghost.x = node.x
    ghost.y = node.y
  }
  return (position: number) => {
    const t = Math.min(1, Math.max(0, position))
    const mix = (a: number, b: number) => a + (b - a) * t
    for (const node of departing) requireNode(copy, node.id).opacity = node.opacity * (1 - t)
    for (const node of entering) requireNode(copy, node.id).opacity = node.opacity * t
    for (const { a, b } of pairs) {
      const c = requireNode(copy, b.id)
      if (b !== to) {
        c.x = a.x + (b.x - a.x) * position
        c.y = a.y + (b.y - a.y) * position
        c.rotation = a.rotation + (((((b.rotation - a.rotation) % 360) + 540) % 360) - 180) * t
      }
      c.width = mix(a.width, b.width)
      c.height = mix(a.height, b.height)
      c.cornerRadius = mix(a.cornerRadius, b.cornerRadius)
      c.opacity = mix(a.opacity, b.opacity)
      for (const key of [
        'topLeftRadius',
        'topRightRadius',
        'bottomLeftRadius',
        'bottomRightRadius',
        'strokeWeight'
      ] as const)
        c[key] = mix(a[key], b[key])
      if (c.effects.length === a.effects.length)
        c.effects.forEach((effect, i) => {
          const l = a.effects[i],
            r = b.effects[i]
          if (
            l.type !== r.type ||
            l.visible !== r.visible ||
            !['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR'].includes(r.type)
          )
            return
          effect.radius = mix(l.radius, r.radius)
          effect.spread = mix(l.spread, r.spread)
          effect.offset = { x: mix(l.offset.x, r.offset.x), y: mix(l.offset.y, r.offset.y) }
          for (const k of ['r', 'g', 'b', 'a'] as const)
            effect.color[k] = mix(l.color[k], r.color[k])
        })
      if (c.strokes.length === a.strokes.length)
        c.strokes.forEach((f, i) => {
          const l = a.strokes[i],
            r = b.strokes[i]
          if (l.type !== 'SOLID' || r.type !== 'SOLID') return
          f.weight = mix(l.weight, r.weight)
          f.opacity = mix(l.opacity, r.opacity)
          for (const k of ['r', 'g', 'b', 'a'] as const) f.color[k] = mix(l.color[k], r.color[k])
        })
      c.fills.forEach((f, i) => {
        const left = a.fills[i],
          right = b.fills[i]
        if (left.type !== 'SOLID' || right.type !== 'SOLID') return
        f.opacity = mix(left.opacity, right.opacity)
        for (const k of ['r', 'g', 'b', 'a'] as const)
          f.color[k] = mix(left.color[k], right.color[k])
      })
    }
    copy.clearAbsPosCache()
    return copy
  }
}

export function scrollDistance(
  graph: SceneGraph,
  frame: SceneNode,
  target: SceneNode,
  axis: 'x' | 'y' = 'y'
) {
  return (
    getAxisAlignedWorldBounds(target, graph)[axis] - getAxisAlignedWorldBounds(frame, graph)[axis]
  )
}

function compatible(a: SceneNode, b: SceneNode) {
  return !(
    a.type !== b.type ||
    a.text !== b.text ||
    a.fills.length !== b.fills.length ||
    b.fills.some((f, i) => f.type !== 'SOLID' || a.fills[i].type !== 'SOLID')
  )
}

// Interpolating individual mask children can reveal pixels outside the crop.
function canTween(nodes: Map<string, SceneNode>) {
  return nodes.size <= 400 && ![...nodes.values()].some((n) => n.isMask)
}
