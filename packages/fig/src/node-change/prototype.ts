import * as v from 'valibot'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString, UNSET_GUID } from '@open-pencil/kiwi/fig/guid'
import type { PrototypeAction } from '@open-pencil/scene-graph'
import type { SceneNode } from '@open-pencil/scene-graph'

import { getOrCreateNodeGuid, type SceneNodeToKiwiContext } from './export/context'
import { actionSchema, readLogic, writeLogic } from './prototype-logic'

const clickSchema = v.looseObject({
  isDeleted: v.optional(v.literal(false)),
  event: v.looseObject({ interactionType: v.literal('ON_CLICK') }),
  actions: v.strictTuple([
    v.looseObject({
      connectionType: v.picklist(['BACK', 'INTERNAL_NODE']),
      navigationType: v.optional(v.literal('NAVIGATE')),
      transitionNodeID: v.optional(v.object({ sessionID: v.number(), localID: v.number() }))
    })
  ])
})

/** Only own a single-action click. A chain or conditional must never be flattened. */
function clickOf(nc: NodeChange) {
  if (!nc.prototypeInteractions?.length) return
  for (const [index, item] of nc.prototypeInteractions.entries()) {
    const result = v.safeParse(clickSchema, item)
    if (!result.success) continue
    const record = result.output
    const action = record.actions[0]
    const target =
      action.connectionType === 'BACK'
        ? 'back'
        : action.transitionNodeID && guidToString(action.transitionNodeID)
    if (target) return { index, record, action, target }
  }
}

export function extractPrototype(nc: NodeChange) {
  if (nc.type === 'SLIDE') return {}
  const click = clickOf(nc)
  return {
    prototypeRules: rulesOf(nc),
    prototypeMotion: click ? motionOf(click.action) : null,
    prototypeFixed: nc.scrollBehavior === 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME',
    prototypeOverlay:
      nc.overlayPositionType || nc.overlayBackgroundInteraction || nc.overlayBackgroundAppearance
        ? {
            anchor: nc.overlayPositionType ?? 'CENTER',
            outside: nc.overlayBackgroundInteraction === 'CLOSE_ON_CLICK_OUTSIDE',
            dim: nc.overlayBackgroundAppearance?.backgroundColor?.a ?? 0
          }
        : null,
    prototypePosition: nc.prototypeStartingPoint?.position ?? null,
    prototypeStart: nc.prototypeStartingPoint?.name ?? null,
    prototypeClick: clickOf(nc)?.target ?? null
  }
}

export function serializePrototype(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: NodeChange,
  counter: { value: number }
) {
  if (node.type === 'SLIDE') return
  if (
    node.prototypeStart != null &&
    (node.prototypeStart !== nc.prototypeStartingPoint?.name ||
      (node.prototypePosition != null &&
        node.prototypePosition !== nc.prototypeStartingPoint?.position))
  ) {
    nc.prototypeStartingPoint = {
      ...nc.prototypeStartingPoint,
      position: node.prototypePosition ?? nc.prototypeStartingPoint?.position ?? '!',
      name: node.prototypeStart
    }
  } else if (node.prototypeStart === null && node.source.editedFields.includes('prototypeStart'))
    delete nc.prototypeStartingPoint
  const previous = clickOf(nc)
  const original = previous && nc.prototypeInteractions?.[previous.index]
  writeRules(context, node, nc, counter)
  const target = node.prototypeClick
  // Older rooms know only the raw fields. Absence there is not an explicit removal.
  if (target == null && !node.source.editedFields.includes('prototypeClick')) return
  if (
    target === undefined ||
    ((previous?.target ?? null) === target && !node.source.editedFields.includes('prototypeMotion'))
  )
    return
  const interactions = [...(nc.prototypeInteractions ?? [])]
  if (previous) previous.index = interactions.indexOf(original)
  if (!target) {
    if (previous) interactions.splice(previous.index, 1)
  } else {
    const back = target === 'back'
    const guid = back ? undefined : getOrCreateNodeGuid(context, target, counter)
    // A removed destination must not silently restore the old link on the next open.
    if (!back && !guid) {
      if (previous) interactions.splice(previous.index, 1)
    } else {
      const action = {
        ...(previous?.action ?? {
          transitionType: 'INSTANT_TRANSITION',
          navigationType: undefined,
          transitionNodeID: undefined
        }),
        ...(node.prototypeMotion &&
        (!previous || node.source.editedFields.includes('prototypeMotion'))
          ? motionFields(node.prototypeMotion)
          : {}),
        connectionType: back ? 'BACK' : 'INTERNAL_NODE'
      }
      if (back) {
        delete action.transitionNodeID
        delete action.navigationType
      } else {
        action.transitionNodeID = guid
        action.navigationType = 'NAVIGATE'
      }
      interactions[previous?.index ?? interactions.length] = {
        ...(previous?.record ?? {
          id: { sessionID: 1, localID: counter.value++ },
          stateManagementVersion: 1,
          isDeleted: false,
          event: { interactionType: 'ON_CLICK' }
        }),
        actions: [action]
      }
    }
  }
  if (interactions.length) nc.prototypeInteractions = interactions
  else delete nc.prototypeInteractions
}

const advanced = v.looseObject({
  isDeleted: v.optional(v.literal(false)),
  event: v.looseObject({
    interactionType: v.picklist([
      'ON_CLICK',
      'ON_HOVER',
      'ON_PRESS',
      'MOUSE_ENTER',
      'MOUSE_LEAVE',
      'MOUSE_IN',
      'MOUSE_OUT',
      'DRAG',
      'AFTER_TIMEOUT',
      'ON_KEY_DOWN'
    ]),
    transitionTimeout: v.optional(v.number()),
    keyTrigger: v.optional(v.looseObject({ keyCodes: v.array(v.number()) }))
  }),
  actions: v.array(actionSchema)
})
function readAction(
  a: v.InferOutput<typeof actionSchema>,
  sourceIndex: number,
  depth = 0
): PrototypeAction {
  if (depth > 12) throw Error('Nested actions')
  return {
    sourceIndex,
    ...(readLogic(a, (child, index) => readAction(child, index, depth + 1)) ?? {
      kind:
        a.connectionType === 'INTERNAL_NODE' ? (a.navigationType ?? 'NAVIGATE') : a.connectionType,
      ...(a.transitionNodeID ? { target: guidToString(a.transitionNodeID) } : {}),
      ...(a.connectionURL ? { url: a.connectionURL } : {}),
      ...motionOf(a)
    })
  }
}
function motionOf(a: Record<string, unknown>) {
  return {
    motion: typeof a.transitionType === 'string' ? a.transitionType : 'INSTANT_TRANSITION',
    duration:
      typeof a.transitionDuration === 'number' ? Math.round(a.transitionDuration * 1000) : 300,
    easing: typeof a.easingType === 'string' ? a.easingType : 'INOUT_CUBIC'
  }
}
function motionFields(a: Partial<ReturnType<typeof motionOf>>) {
  return {
    transitionType: a.motion ?? 'INSTANT_TRANSITION',
    transitionDuration: (a.duration ?? 300) / 1000,
    easingType: a.easing ?? 'INOUT_CUBIC'
  }
}
function rulesOf(nc: NodeChange): SceneNode['prototypeRules'] {
  const skip = clickOf(nc)?.index
  return (nc.prototypeInteractions ?? []).flatMap((raw, slot) => {
    if (slot === skip) return []
    const result = v.safeParse(advanced, raw)
    if (!result.success || !result.output.actions.length) return []
    const { event, actions } = result.output
    let decoded: PrototypeAction[]
    try {
      decoded = actions.map((a, i) => readAction(a, i))
    } catch {
      return []
    }
    return [
      {
        slot,
        trigger: event.interactionType,
        key: event.keyTrigger?.keyCodes[0] ?? 13,
        delay: Math.round((event.transitionTimeout ?? 0.8) * 1000),
        actions: decoded
      }
    ]
  })
}

function writeRules(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: NodeChange,
  counter: { value: number }
) {
  const edited = node.source.editedFields
  if (node.prototypeFixed) nc.scrollBehavior = 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME'
  else if (edited.includes('prototypeFixed')) nc.scrollBehavior = 'SCROLLS'
  const overlay = node.prototypeOverlay
  if (
    overlay &&
    (edited.includes('prototypeOverlay') ||
      (!nc.overlayPositionType &&
        !nc.overlayBackgroundInteraction &&
        !nc.overlayBackgroundAppearance))
  ) {
    nc.overlayPositionType = overlay.anchor
    nc.overlayBackgroundInteraction = overlay.outside ? 'CLOSE_ON_CLICK_OUTSIDE' : 'NONE'
    const prior = nc.overlayBackgroundAppearance
    nc.overlayBackgroundAppearance = {
      ...prior,
      backgroundType: overlay.dim ? 'SOLID_COLOR' : 'NONE',
      backgroundColor: { r: 0, g: 0, b: 0, ...prior?.backgroundColor, a: overlay.dim }
    }
  }
  const rules = node.prototypeRules ?? []
  if (!rules.length && !edited.includes('prototypeRules')) return
  const prev = rulesOf(nc)
  if (JSON.stringify(prev) === JSON.stringify(rules)) return
  const raw = nc.prototypeInteractions ?? []
  const slots = new Set(prev.map((r) => r.slot))
  const retained = new Set(rules.map((r) => r.slot))
  const entries = rules.map((rule) => {
    const parsed = v.safeParse(advanced, rule.slot === undefined ? null : raw[rule.slot])
    const old = parsed.success ? parsed.output : undefined
    const original = prev.find((r) => r.slot === rule.slot)
    if (old && JSON.stringify(original) === JSON.stringify(rule)) return old
    const event = { ...old?.event, interactionType: rule.trigger }
    if (rule.trigger !== original?.trigger || rule.delay !== original.delay) {
      if (rule.trigger === 'AFTER_TIMEOUT') event.transitionTimeout = (rule.delay ?? 800) / 1000
      else delete event.transitionTimeout
    }
    if (rule.trigger !== original?.trigger || rule.key !== original.key) {
      if (rule.trigger === 'ON_KEY_DOWN')
        event.keyTrigger = { keyCodes: [rule.key ?? 13], triggerDevice: 'KEYBOARD' }
      else delete event.keyTrigger
    }
    function write(
      a: PrototypeAction,
      prior?: v.InferOutput<typeof actionSchema>
    ): Record<string, unknown> {
      const initial = prior && readAction(prior, a.sourceIndex ?? 0)
      if (prior && JSON.stringify(initial) === JSON.stringify(a)) return prior
      const logic = writeLogic(context, a, write, prior)
      if (logic) return logic
      const direct = ['BACK', 'CLOSE', 'URL'].includes(a.kind)
      const out: Record<string, unknown> = {
        ...(prior?.connectionType === (direct ? a.kind : 'INTERNAL_NODE') ? prior : {}),
        ...(!prior ? motionFields(a) : {}),
        connectionType: direct ? a.kind : 'INTERNAL_NODE'
      }
      if (prior) {
        if (a.motion !== initial?.motion) out.transitionType = a.motion
        if (a.duration !== initial?.duration) out.transitionDuration = (a.duration ?? 300) / 1000
        if (a.easing !== initial?.easing) out.easingType = a.easing
      }
      delete out.transitionNodeID
      delete out.navigationType
      delete out.connectionURL
      if (a.kind === 'URL') out.connectionURL = a.url
      if (!direct) {
        const id = a.target && getOrCreateNodeGuid(context, a.target, counter)

        out.navigationType = a.kind
        out.transitionNodeID = id || UNSET_GUID
      }
      return out
    }
    const actions = rule.actions.map((a) =>
      write(a, a.sourceIndex === undefined ? undefined : old?.actions[a.sourceIndex])
    )
    return {
      ...(old ?? { id: { sessionID: 1, localID: counter.value++ }, stateManagementVersion: 1 }),
      event,
      actions
    }
  })
  const result = raw.flatMap((r, i) =>
    !slots.has(i) ? [r] : retained.has(i) ? entries.splice(0, 1) : []
  )
  result.push(...entries)
  nc.prototypeInteractions = result
}

/** Uneditable records are retained verbatim. Their embedded GUIDs may refer to another file. */
export function opaqueInteractionCount(node: SceneNode) {
  const raw = node.source.fig.rawNodeFields.prototypeInteractions
  if (node.type === 'SLIDE' || !Array.isArray(raw) || !raw.length) return 0
  const nc: NodeChange = { prototypeInteractions: raw }
  return raw.length - rulesOf(nc).length - Number(!!clickOf(nc))
}
