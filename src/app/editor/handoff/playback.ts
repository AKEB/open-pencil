import { isEqual } from 'es-toolkit'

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

export function openPrototypeLink(
  value: string | undefined,
  explicit: boolean,
  open: (href: string, target: string, features: string) => void
) {
  const url = externalLink(value)
  if (!explicit || !url) return false
  open(url, '_blank', 'noopener,noreferrer')
  return true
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

// Keep the contents of a changed crop together. A mask at the root can
// affect every sibling, so only a nested boundary can be isolated.
function isolatedBranches(
  from: SceneNode,
  to: SceneNode,
  start: Map<string, SceneNode>,
  end: Map<string, SceneNode>
) {
  if (from.clipsContent !== to.clipsContent || start.size > 400 || end.size > 400) return undefined
  const isolated = new Set<string>()
  for (const [key, node] of end) {
    const prior = start.get(key)
    if (prior && prior.clipsContent !== node.clipsContent) isolated.add(key)
  }
  if (!isolated.size && matchingMasks(start, end)) return isolated
  for (const [root, tree] of [
    [from, start],
    [to, end]
  ] as const) {
    const branch = new Map<string, string>()
    for (const [key, node] of tree) {
      const top = node.parentId === root.id ? key : branch.get(node.parentId ?? '')
      if (!top || (node.isMask && top === key)) return undefined
      branch.set(node.id, top)
      if (node.isMask || isolated.has(key)) isolated.add(top)
    }
  }
  return isolated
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
  if (start.size > 400 || end.size > 400) return undefined
  if (previous === g && from.id !== to.id && !matchingMasks(start, end)) {
    const rootMask = (node: SceneNode) =>
      g.getChildren(node.id).some((child) => child.visible && child.isMask)
    if (rootMask(from) || rootMask(to)) return maskedTween(g, page, from, to)
  }
  return interpolateLayers(g, page, from, to, previous, false, start, end)
}
function interpolateLayers(
  g: SceneGraph,
  page: string,
  from: SceneNode,
  to: SceneNode,
  previous: SceneGraph,
  pairedStacks: boolean,
  start: Map<string, SceneNode>,
  end: Map<string, SceneNode>
) {
  const isolated = isolatedBranches(from, to, start, end)
  if (!isolated) return undefined
  const entering: SceneNode[] = []
  const pairs: { a: SceneNode; b: SceneNode }[] = [{ a: from, b: to }]
  const parents = new Map([[from.id, to.id]])
  for (const [key, b] of end) {
    if (entering.some((n) => n.id === b.parentId)) continue
    const a = start.get(key)
    if (
      isolated.has(key) ||
      !a ||
      parents.get(a.parentId ?? '') !== b.parentId ||
      !compatible(a, b)
    ) {
      if ([...parents.values()].includes(b.parentId ?? '')) entering.push(b)
      continue
    }
    parents.set(a.id, b.id)
    pairs.push({ a, b })
  }
  if (!pairedStacks && isolated.size && pairs.length === 1) return undefined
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
    b.fills.some(
      (f, i) => f.type !== a.fills[i].type || (f.type !== 'SOLID' && !isEqual(f, a.fills[i]))
    )
  )
}

// A visible mask scopes the rest of the sibling stack. Moving a child of
// that stack alone could expose private pixels. Isolate both endpoint stacks
// before matching the independent layers and slide each stack as a unit.
function maskedTween(
  g: SceneGraph,
  page: string,
  from: SceneNode,
  to: SceneNode
): ((position: number) => SceneGraph) | undefined {
  const copy = extractPageContext(g, page, [from.id, to.id], { shareTables: true })
  function wrap(frame: SceneNode) {
    const children = copy.getChildren(frame.id)
    const first = children.findIndex((child) => child.visible && child.isMask)
    if (first === -1) return undefined
    const anchor = children[first]
    const stack = copy.createNode('GROUP', frame.id, {
      name: 'Mask stack ' + frame.id,
      x: 0,
      y: 0,
      width: frame.width,
      height: frame.height,
      fills: []
    })
    for (const child of children.slice(first)) {
      const { x, y } = child
      copy.reparentNode(child.id, stack.id)
      copy.updateNode(child.id, { x, y })
    }
    return { id: stack.id, x: anchor.x, y: anchor.y, kind: anchor.type, mode: anchor.maskType }
  }
  const a = wrap(from),
    b = wrap(to)
  const source = requireNode(copy, from.id),
    destination = requireNode(copy, to.id)
  const render = interpolateLayers(
    copy,
    page,
    source,
    destination,
    copy,
    !!a && !!b && (a.kind !== b.kind || a.mode !== b.mode),
    paths(copy, source),
    paths(copy, destination)
  )
  if (!render || !a || !b) return render
  return (position) => {
    const scene = render(position)
    const t = Math.min(1, Math.max(0, position))
    for (const [id, distance] of [
      [a.id, t],
      [b.id, t - 1]
    ] as const) {
      const stack = requireNode(scene, id)
      stack.x = (b.x - a.x) * distance
      stack.y = (b.y - a.y) * distance
    }
    scene.clearAbsPosCache()
    return scene
  }
}

// Only morph individual masks in the same stacking order and with the same masked siblings.
function matchingMasks(start: Map<string, SceneNode>, end: Map<string, SceneNode>) {
  if (start.size > 400 || end.size > 400) return false
  const a = [...start],
    b = [...end]
  if (!a.some(([, n]) => n.isMask) && !b.some(([, n]) => n.isMask)) return true
  return (
    a.length === b.length &&
    a.every(([path, node], i) => {
      const [other, next] = b[i]
      return (
        path === other &&
        node.isMask === next.isMask &&
        compatible(node, next) &&
        (!node.isMask || node.maskType === next.maskType)
      )
    })
  )
}
