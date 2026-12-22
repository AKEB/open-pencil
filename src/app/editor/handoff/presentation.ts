import type { PrototypeAction, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { canPlayVideo } from '@/app/document/io/browser'
import type { EditorStore } from '@/app/editor/active-store'

import { videoLevels, type Levels } from './branches'
import { counterId } from './counters'
import { formRegions, type FormRegion } from './fields'
import { executeLogic } from './logic'
import { field } from './measure'
import { mediaClip } from './media'
import { allowsScroll, type Rule, descendants, rulesFor, sceneFor, scrollScene } from './playback'
import { screens } from './prototype'
import { requireNode } from './require-node'
import { timing, transitionFallback } from './transition'
import { png } from './versions'

function supportedTrigger(rule: Rule, offline: boolean) {
  if (
    offline &&
    [
      'MOUSE_UP',
      'GAMEPAD_BUTTON',
      'MOUSE_ENTER',
      'MOUSE_IN',
      'ON_HOVER',
      'MOUSE_LEAVE',
      'MOUSE_OUT',
      'ON_PRESS',
      'MOUSE_DOWN'
    ].includes(rule.trigger)
  )
    return true
  return ['ON_CLICK', 'DRAG', 'AFTER_TIMEOUT', 'ON_KEY_DOWN'].includes(rule.trigger)
}
function setTrigger(link: Slide['links'][number], rule: Rule) {
  if (rule.trigger === 'DRAG') link.drag = true
  if (['MOUSE_ENTER', 'MOUSE_IN', 'ON_HOVER'].includes(rule.trigger)) link.pointer = 'enter'
  if (['MOUSE_LEAVE', 'MOUSE_OUT'].includes(rule.trigger)) link.pointer = 'leave'
  if (['MOUSE_DOWN', 'ON_PRESS'].includes(rule.trigger)) link.pointer = 'press'
  if (rule.trigger === 'MOUSE_UP') link.release = true
  if (rule.trigger === 'GAMEPAD_BUTTON') link.controller = rule.key ?? 0
  if (rule.trigger === 'ON_KEY_DOWN') link.key = rule.key ?? 13
  if (rule.trigger === 'AFTER_TIMEOUT')
    link.timer = Math.min(600000, Math.max(100, rule.delay ?? 800))
}
export const offlineStateLimit = 80
export type Slide = {
  fields?: FormRegion[]
  media?: {
    data: string
    cue: number
    to?: number
    captions?: string
    loop?: boolean
    levels?: Levels
  }
  image: string
  left?: number
  right?: number
  up?: number
  down?: number
  outside?: boolean
  dim?: number
  anchor?: string
  designWidth?: number
  position?: Vector
  links: {
    x: number
    y: number
    w: number
    h: number
    to: number
    key?: number
    timer?: number
    drag?: boolean
    release?: boolean
    pointer?: 'enter' | 'leave' | 'press'
    controller?: number
    curve?: string
    from?: string
    overlay?: boolean
    swap?: boolean
    motion?: number
    push?: boolean
  }[]
}

/** Snapshot the reachable click graph only. No source data or labels cross the package boundary. */
export async function presentation(
  store: EditorStore,
  start: string,
  offline = false,
  includeMedia = false,
  includeTables = false,
  limits: ReadonlyMap<string, number> = new Map()
) {
  const g = store.graph,
    page = store.state.currentPageId,
    revision = store.state.sceneVersion
  const frames = screens(g, page)
  // Replay a short path on a private graph. Keep only the paths and rasters in memory.
  type Step = { source: string; actions: PrototypeAction[] }
  type State = {
    id: string
    path: Step[]
    scroll?: { id: string; offset: number; up: number; axis: 'x' | 'y' }
  }
  const queue: State[] = [{ id: start, path: [] }]
  const keys = new Map<string, number>()
  function replay(path: Step[]) {
    if (!path.length) return g
    const scene = sceneFor(g, page)
    for (const step of path)
      Array.from(executeLogic(scene, step.source, step.actions, () => undefined))
    return scene
  }
  function key(id: string, scene: typeof g) {
    return JSON.stringify([
      id,
      scene.getNode(page)?.variableModes,
      Array.from(scene.variables, ([k, v]) => [k, v.valuesByMode])
    ])
  }
  keys.set(key(start, g), 0)
  const slides: Slide[] = []
  const names: string[] = []
  // Finite navigation is bounded by artifact size. Dynamic loops need their own budget.
  let generatedStates = 0,
    encodedBytes = 0
  const frameIds = new Set(frames.map((f) => f.id))
  const approximations = new Set<string>()
  const omissions: { screen: string; layer: string; trigger: string; reason: string }[] = []
  for (const state of queue) await renderSlide(state)
  async function renderSlide(state: State) {
    const { id, path } = state
    const scene = state.scroll ? sceneFor(replay(path), page) : replay(path)
    if (state.scroll)
      scrollScene(
        scene,
        requireNode(scene, state.scroll.id),
        state.scroll.offset,
        0,
        state.scroll.axis
      )
    const frame = scene.getNode(id)
    if (!frame || !frameIds.has(id)) throw new Error('Unable to complete presentation operation')

    const frameName = frame.name
    const root = getAxisAlignedWorldBounds(frame, scene)
    const links: Slide['links'] = []
    const nodes = descendants(scene, frame)
    for (const node of nodes) for (const rule of rulesFor(scene, node)) addRule(node, rule)
    function addRule(node: SceneNode, rule: Rule) {
      const issue = {
        screen: frameName,
        layer: node.name,
        trigger: rule.trigger,
        reason: 'trigger'
      }
      omissions.push(issue)
      if (!supportedTrigger(rule, offline)) return
      issue.reason = 'empty'
      const actions = rule.actions
      if (!actions.length) return
      const b = getAxisAlignedWorldBounds(node, scene)
      const clamp = (n: number) => Math.min(100, Math.max(0, n))
      const x = clamp(((b.x - root.x) * 100) / root.width),
        y = clamp(((b.y - root.y) * 100) / root.height)
      const w = clamp(((b.x + b.width - root.x) * 100) / root.width) - x,
        h = clamp(((b.y + b.height - root.y) * 100) / root.height) - y
      issue.reason = 'clipped'
      if (!w || !h) return
      if (clippedByParent(node, b)) return
      issue.reason = 'logic'
      try {
        const result = resolveActions(node, actions)
        const key = offline && limits.size ? counterId(actions) : undefined
        const limit = key ? limits.get(key) : undefined
        if (key && limit !== undefined) {
          const quantity = result.next.resolveVariableForNode(node.id, key)
          if (typeof quantity === 'number' && quantity > limit) {
            omissions.pop()
            return
          }
        }
        const target = destination(result, issue, node, actions)
        if (!target) return
        const link: Slide['links'][number] = { ...target, x, y, w, h }
        setTrigger(link, rule)
        links.push(link)
        const motion = result.moves.at(0)
        const fallback = motion && transitionFallback(motion, offline)
        if (fallback) approximations.add(frameName + ' / ' + node.name + ' · ' + fallback)
        omissions.pop()
      } catch {
        issue.reason = 'logic'
      }
    }
    function clippedByParent(node: SceneNode, b: typeof root) {
      let parent = scene.getNode(node.parentId ?? '')
      let clipped = false
      while (parent && parent.id !== id) {
        if (parent.clipsContent) {
          const r = getAxisAlignedWorldBounds(parent, scene)
          if (
            b.x + b.width <= r.x ||
            b.y + b.height <= r.y ||
            b.x >= r.x + r.width ||
            b.y >= r.y + r.height
          ) {
            clipped = true
            break
          }
        }
        parent = scene.getNode(parent.parentId ?? '')
      }
      return clipped
    }
    function resolveActions(node: SceneNode, actions: PrototypeAction[]) {
      const mutates = actions.some((a) => a.kind === 'CONDITIONAL' || a.kind.startsWith('SET_'))
      const next = mutates ? sceneFor(scene, page) : scene
      const changed = { dirty: false }
      const moves = [
        ...executeLogic(next, node.id, actions, () => {
          changed.dirty = true
        })
      ]
      return { moves, next, dirty: changed.dirty }
    }
    function transition(move?: PrototypeAction) {
      const overlay = move?.kind === 'OVERLAY' || move?.kind === 'SWAP'
      if (!offline && overlay)
        return move.kind === 'SWAP' ? { overlay: true, swap: true } : { overlay: true }
      if (offline && move)
        return {
          overlay,
          swap: move.kind === 'SWAP',
          curve: timing(move),
          push: move.motion?.startsWith('PUSH_FROM_'),
          from: move.motion?.split('_FROM_')[1],
          motion:
            move.motion === 'INSTANT_TRANSITION'
              ? 0
              : Math.max(0, Math.min(2000, move.duration ?? 0))
        }
      return {}
    }
    function destination(
      result: ReturnType<typeof resolveActions>,
      issue: { reason: string },
      node: SceneNode,
      actions: PrototypeAction[]
    ) {
      const { moves, next, dirty } = result
      let to = -1

      issue.reason = 'navigation'
      if (moves.length > 1) return undefined
      const move = moves.at(0)
      const extra = transition(move)
      const overlay = extra.overlay
      if (move?.kind === 'BACK' || move?.kind === 'CLOSE') {
        if (result.dirty) return undefined
      } else {
        if (move && !overlay && move.kind !== 'NAVIGATE') return undefined
        const target = move ? move.target : id
        issue.reason = 'target'
        if (!target || !frameIds.has(target)) return undefined
        to = enqueue(target, next, dirty, issue, node, actions)
        if (to < 0) return undefined
      }
      return { ...extra, to }
    }
    function enqueue(
      target: string,
      next: typeof scene,
      dirty: boolean,
      issue: { reason: string },
      node: SceneNode,
      actions: PrototypeAction[]
    ) {
      const hash = key(target, next)
      const to = keys.get(hash) ?? queue.length
      if (to === queue.length) {
        issue.reason = 'limit'
        if (!offline && to >= 100) return -1
        if (offline && dirty && ++generatedStates > offlineStateLimit) return -1
        keys.set(hash, to)
        queue.push({
          id: target,
          path: dirty ? [...path, { source: node.id, actions }] : path
        })
      }
      return to
    }
    const bytes = await store.renderExportImage(
      [id],
      Math.min(2, 1440 / Math.max(root.width, root.height)),
      'PNG',
      page,
      { useAbsoluteBounds: true, scene }
    )
    if (!bytes) throw new Error('Unable to complete presentation operation')
    const slide: Slide = { image: await png(bytes), links }
    function attachMedia(screen: SceneNode) {
      if (!field(screen, 'media')) return
      const clip = mediaClip(screen)
      const issue = { screen: screen.name, layer: screen.name, trigger: 'MEDIA', reason: 'media' }
      if (
        !offline ||
        !includeMedia ||
        !clip ||
        !canPlayVideo(clip.data.slice(5, clip.data.indexOf(';')))
      ) {
        omissions.push(issue)
        return
      }
      const media: NonNullable<Slide['media']> = { data: clip.data, cue: clip.cue }
      if (clip.captions) media.captions = clip.captions
      if (clip.loop && !clip.target) media.loop = true
      media.levels = videoLevels(screen)
      if (clip.target) {
        if (frameIds.has(clip.target))
          media.to = enqueue(clip.target, scene, false, issue, screen, [])
        else omissions.push({ ...issue, reason: 'target' })
      }
      encodedBytes += media.data.length
      slide.media = media
    }
    attachMedia(frame)
    const fields = formRegions(scene, frame).filter((item) => {
      if (!item.rows) return true
      if (!includeTables)
        omissions.push({ screen: frame.name, layer: frame.name, trigger: 'DATA', reason: 'table' })
      else encodedBytes += new TextEncoder().encode(JSON.stringify(item.rows)).length
      return includeTables
    })
    if (fields.length) slide.fields = fields
    configureViewport(slide, frame)
    function configureViewport(slide: Slide, frame: SceneNode) {
      if (offline || frame.prototypeOverlay) {
        if (offline) {
          slide.designWidth = frame.width
          slide.anchor = frame.prototypeOverlay?.anchor
          if (slide.anchor === 'MANUAL')
            slide.position = frame.prototypeOverlay?.position ?? { x: 0, y: 0 }
        }
        slide.outside = frame.prototypeOverlay?.outside ?? false
        slide.dim = frame.prototypeOverlay?.dim ?? 0.4
      }
      if (state.scroll?.axis === 'x') slide.left = state.scroll.up
      else slide.up = state.scroll?.up
      addScroll(slide)
    }
    function addScroll(slide: Slide) {
      for (const axis of ['x', 'y'] as const) {
        if (state.scroll && state.scroll.axis !== axis) continue
        const size = axis === 'x' ? 'width' : 'height'
        for (const n of nodes) {
          if (state.scroll && n.id !== state.scroll.id) continue
          if (n !== frame && !(n.type === 'FRAME' && n.clipsContent)) continue
          if (!allowsScroll(n, axis)) continue
          const more = scene
            .getChildren(n.id)
            .reduce(
              (v, c) =>
                c.visible && !c.prototypeFixed ? Math.max(v, c[axis] + c[size] - n[size]) : v,
              0
            )
          if (more < 1) continue
          if (++generatedStates > offlineStateLimit || (!offline && queue.length >= 100)) {
            const issue = { screen: frameName, layer: n.name, trigger: 'SCROLL', reason: 'limit' }
            omissions.push(issue)
            break
          }
          const offset = (state.scroll?.offset ?? 0) + Math.min(more, Math.max(1, n[size] * 0.85))
          slide[axis === 'x' ? 'right' : 'down'] = queue.length
          queue.push({ id, path, scroll: { axis, id: n.id, offset, up: slides.length } })
          break
        }
      }
    }
    encodedBytes += slide.image.length
    if (offline && encodedBytes > 96 * 1024 * 1024) throw new Error('Presentation too large')
    slides.push(offline ? slide : encodeScrollKeys(slide))
    if (
      revision !== store.state.sceneVersion ||
      page !== store.state.currentPageId ||
      store.graph !== g
    )
      throw new Error('Unable to complete presentation operation')
    names.push(frame.name)
  }
  return {
    slides,
    names,
    skipped: omissions.length,
    omissions,
    approximations: [...approximations]
  }
}

// Keep the wire representation compatible with viewers that support only key actions.
// A zero-area hotspot is reserved for viewport navigation. Explicit key bindings win.
export function encodeScrollKeys(slide: Slide): Slide {
  const links = [...slide.links]
  for (const [direction, key] of [
    ['up', 33],
    ['down', 34],
    ['left', 37],
    ['right', 39]
  ] as const) {
    const target = slide[direction]
    if (target === undefined || slide.links.some((item) => item.key === key)) continue
    links.push({ x: 0, y: 0, w: 0, h: 0, key, to: target })
  }
  const result: Slide = { image: slide.image, links }
  if (slide.outside !== undefined) result.outside = slide.outside
  if (slide.dim !== undefined) result.dim = slide.dim
  if (slide.fields)
    result.fields = slide.fields.map(({ x, y, w, h, rows, slot, cards }) => ({
      x,
      y,
      w,
      h,
      ...(rows && { rows }),
      ...(cards && { cards }),
      ...(slot !== undefined && { slot })
    }))
  return result
}
