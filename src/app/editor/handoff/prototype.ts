import { resolveEditorProfile } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { hitTestPrototype } from '@open-pencil/scene-graph/hit-test'
import { compareOrderKeys, siblingOrderKeys } from '@open-pencil/scene-graph/order-keys'
import { prototypeActions } from '@open-pencil/scene-graph/transfer'

import type { EditorStore } from '@/app/editor/active-store'

import { handoff } from './rollout'

export function screens(graph: SceneGraph, page: string) {
  const frames: SceneNode[] = []
  function visit(id: string) {
    for (const child of graph.getChildren(id)) {
      if (!child.visible) continue
      if (child.type === 'SECTION') visit(child.id)
      if (child.type === 'FRAME') frames.push(child)
    }
  }
  visit(page)
  return frames
}

export function clickAt(graph: SceneGraph, frame: SceneNode, x: number, y: number) {
  let node = hitTestPrototype(graph, x, y, frame.id)
  while (node && node.id !== frame.id) {
    if (node.prototypeClick) return node.prototypeClick
    node = graph.getNode(node.parentId ?? '') ?? null
  }
  return frame.prototypeClick
}

export interface Flow {
  id: string
  name: string
  position: string | null
}
type Action = { type: 'back' } | { type: 'navigate'; target: string }
interface Interaction {
  source: string
  label: string
  trigger: string
  action: Action
  transition: string
}

export function flowsFor(frames: SceneNode[]): Flow[] {
  return frames
    .flatMap((f) =>
      f.prototypeStart ? [{ id: f.id, name: f.prototypeStart, position: f.prototypePosition }] : []
    )
    .sort((a, b) => compareOrderKeys(a.position ?? '!', b.position ?? '!'))
}

export function prototypeIndex(graph: SceneGraph, page: string) {
  const frames = screens(graph, page)
  const ids = new Set(frames.map((f) => f.id))
  const incoming = new Map<string, Interaction[]>()
  const broken: Interaction[] = []
  const owners = new Map<string, string>()
  function visit(node: SceneNode, frame: SceneNode) {
    if (!node.visible || node.internalOnly) return
    owners.set(node.id, frame.id)
    function add(target: string, trigger: string, transition: string) {
      const link: Interaction = {
        source: node.id,
        label: node === frame ? frame.name : frame.name + ' / ' + node.name,
        trigger,
        transition,
        action: { type: 'navigate', target }
      }
      const list = ids.has(target) ? (incoming.get(target) ?? []) : broken
      if (!list.some((l) => l.source === node.id)) list.push(link)
      if (ids.has(target)) incoming.set(target, list)
    }
    if (node.prototypeClick && node.prototypeClick !== 'back')
      add(node.prototypeClick, 'ON_CLICK', node.prototypeMotion?.motion ?? 'INSTANT_TRANSITION')
    for (const r of node.prototypeRules)
      for (const a of prototypeActions([r]))
        if (['NAVIGATE', 'OVERLAY', 'SWAP'].includes(a.kind))
          add(a.target ?? '', r.trigger, a.motion ?? 'INSTANT_TRANSITION')
    for (const child of graph.getChildren(node.id)) visit(child, frame)
  }
  for (const frame of frames) visit(frame, frame)
  return { incoming, broken, owners, flows: flowsFor(frames) }
}

export function retargetRules(node: SceneNode, old: string, target: string, index?: number) {
  const rules = structuredClone(node.prototypeRules)
  let changed = false
  for (const [i, action] of Array.from(prototypeActions(rules)).entries()) {
    if (index !== undefined && index !== i) continue
    if (action.target === old && ['NAVIGATE', 'OVERLAY', 'SWAP'].includes(action.kind)) {
      action.target = target
      changed = true
      break
    }
  }
  return changed ? rules : undefined
}
export function ruleConnection(node: SceneNode) {
  if (node.prototypeClick) return undefined
  for (const [i, r] of node.prototypeRules.entries()) {
    const j = r.actions.findIndex((a) => ['NAVIGATE', 'OVERLAY', 'SWAP'].includes(a.kind))
    if (j !== -1) return { i, j, target: r.actions[j].target }
  }
  return undefined
}

export function wireConnection(store: EditorStore, source: string, target: string | null) {
  const n = store.graph.getNode(source)
  if (!n || !handoff.edit || !resolveEditorProfile(store.state).edits) return
  const link = ruleConnection(n)
  if (!link) return setConnection(store, source, target)
  if (target === link.target) return
  const rules = [...n.prototypeRules]
  const { i, j } = link
  const actions = [...rules[i].actions]
  if (target) actions[j] = { ...actions[j], target }
  else actions.splice(j, 1)
  if (actions.length) rules[i] = { ...rules[i], actions }
  else rules.splice(i, 1)
  store.updateNodeWithUndo(source, { prototypeRules: rules }, 'Edit connection')
}

export function setConnection(store: EditorStore, source: string, target: string | null) {
  if (!handoff.edit || !resolveEditorProfile(store.state).edits) return
  const node = store.graph.getNode(source)
  if (!node || node.prototypeClick === target) return
  const index = prototypeIndex(store.graph, store.state.currentPageId)
  const owner = index.owners.get(source)
  if (
    !owner ||
    (target && target !== 'back' && (owner === target || index.owners.get(target) !== target))
  )
    return
  store.updateNodeWithUndo(source, { prototypeClick: target }, 'Edit connection')
}

export function moveFlow(store: EditorStore, index: number, delta: 1 | -1) {
  if (!handoff.edit || !resolveEditorProfile(store.state).edits) return
  const flows = flowsFor(screens(store.graph, store.state.currentPageId))
  if (!flows[index] || !flows[index + delta]) return
  const [moved] = flows.splice(index, 1)
  flows.splice(index + delta, 0, moved)
  const positions = siblingOrderKeys(flows.map((f) => f.position))
  store.undo.runBatch('Reorder flows', () =>
    flows.forEach((f, i) => {
      if (f.position !== positions[i])
        store.updateNodeWithUndo(f.id, { prototypePosition: positions[i] }, 'Move flow')
    })
  )
}
