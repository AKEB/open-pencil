import * as v from 'valibot'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString, UNSET_GUID } from '@open-pencil/kiwi/fig/guid'
import type { PrototypeAction, SceneNode } from '@open-pencil/scene-graph'

import { getOrCreateNodeGuid, type SceneNodeToKiwiContext } from '../export/context'
import { readLogic, writeLogic } from './logic'
import { actionSchema } from './schema'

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
  if (!nc.prototypeInteractions?.length) return undefined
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
  return undefined
}

function scrollDirection(value?: string): SceneNode['prototypeScroll'] {
  if (value === 'NONE' || value === 'HORIZONTAL' || value === 'VERTICAL' || value === 'BOTH')
    return value
  return null
}
export function extractPrototype(nc: NodeChange) {
  if (nc.type === 'SLIDE') return {}
  const click = clickOf(nc)
  return {
    prototypeRules: rulesOf(nc),
    prototypeMotion: click ? motionOf(click.action) : null,
    prototypeScroll: scrollDirection(nc.scrollDirection),
    prototypeFixed: nc.scrollBehavior === 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME',
    prototypeOverlay:
      nc.overlayPositionType || nc.overlayBackgroundInteraction || nc.overlayBackgroundAppearance
        ? {
            anchor: nc.overlayPositionType ?? 'CENTER',
            ...(nc.overlayRelativePosition ? { position: { ...nc.overlayRelativePosition } } : {}),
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
  counter: { value: number },
  interactionsWritten = false
) {
  if (node.type === 'SLIDE') return
  writeStart(node, nc)
  const previous = clickOf(nc)
  const original = previous && nc.prototypeInteractions?.[previous.index]
  writeRules(context, node, nc, counter, interactionsWritten)
  if (interactionsWritten) return
  const target = node.prototypeClick
  // Older rooms know only the raw fields. Absence there is not an explicit removal.
  if (
    !Object.hasOwn(node, 'prototypeClick') ||
    (target == null && !node.source.editedFields.includes('prototypeClick'))
  )
    return
  if (
    (previous?.target ?? null) === target &&
    !node.source.editedFields.includes('prototypeMotion')
  )
    return
  const interactions = [...(nc.prototypeInteractions ?? [])]
  if (previous) previous.index = interactions.indexOf(original)
  if (!target) {
    if (previous) interactions.splice(previous.index, 1)
  } else {
    connect(target)
  }
  function connect(target: string) {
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

const advancedSchema = v.looseObject({
  isDeleted: v.optional(v.literal(false)),
  event: v.looseObject({
    interactionType: v.picklist([
      'ON_CLICK',
      'ON_HOVER',
      'ON_PRESS',
      'MOUSE_DOWN',
      'MOUSE_UP',
      'MOUSE_ENTER',
      'MOUSE_LEAVE',
      'MOUSE_IN',
      'MOUSE_OUT',
      'DRAG',
      'AFTER_TIMEOUT',
      'ON_KEY_DOWN'
    ]),
    transitionTimeout: v.optional(v.number()),
    keyTrigger: v.optional(
      v.looseObject({ keyCodes: v.array(v.number()), triggerDevice: v.optional(v.string()) })
    )
  }),
  actions: v.array(actionSchema)
})
function readAction(
  a: v.InferOutput<typeof actionSchema>,
  sourceIndex: number,
  depth = 0
): PrototypeAction {
  if (depth > 12) throw new Error('Nested actions')
  const logic = readLogic(a, (child, index) => readAction(child, index, depth + 1))
  if (logic) return { sourceIndex, ...logic }
  const action: PrototypeAction = {
    sourceIndex,
    kind:
      a.connectionType === 'INTERNAL_NODE' ? (a.navigationType ?? 'NAVIGATE') : a.connectionType,
    ...motionOf(a)
  }
  if (a.transitionNodeID) action.target = guidToString(a.transitionNodeID)
  if (a.connectionURL) action.url = a.connectionURL
  return action
}
function motionOf(a: Record<string, unknown>) {
  return {
    motion: typeof a.transitionType === 'string' ? a.transitionType : 'INSTANT_TRANSITION',
    duration:
      typeof a.transitionDuration === 'number' ? Math.round(a.transitionDuration * 1000) : 300,
    easingFunction:
      Array.isArray(a.easingFunction) && a.easingFunction.every(Number.isFinite)
        ? a.easingFunction.map(Number)
        : undefined,
    easing: typeof a.easingType === 'string' ? a.easingType : 'INOUT_CUBIC'
  }
}
function motionFields(a: Partial<ReturnType<typeof motionOf>>) {
  return {
    transitionType: a.motion ?? 'INSTANT_TRANSITION',
    transitionDuration: (a.duration ?? 300) / 1000,
    easingFunction: a.easingFunction,
    easingType: a.easing ?? 'INOUT_CUBIC'
  }
}
function rulesOf(nc: NodeChange): SceneNode['prototypeRules'] {
  const skip = clickOf(nc)?.index
  return (nc.prototypeInteractions ?? []).flatMap((raw, slot) => {
    if (slot === skip) return []
    const result = v.safeParse(advancedSchema, raw)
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
        trigger:
          event.interactionType === 'ON_KEY_DOWN' &&
          event.keyTrigger?.triggerDevice &&
          event.keyTrigger.triggerDevice !== 'KEYBOARD'
            ? 'GAMEPAD_BUTTON'
            : event.interactionType,
        key: event.keyTrigger?.keyCodes[0] ?? 13,
        delay: Math.round((event.transitionTimeout ?? 0.8) * 1000),
        actions: decoded
      }
    ]
  })
}

function writeEvent(
  rule: SceneNode['prototypeRules'][number],
  original: SceneNode['prototypeRules'][number] | undefined,
  old: v.InferOutput<typeof advancedSchema> | undefined
) {
  const pad = rule.trigger === 'GAMEPAD_BUTTON'
  const event = { ...old?.event, interactionType: pad ? 'ON_KEY_DOWN' : rule.trigger }
  if (rule.trigger !== original?.trigger || rule.delay !== original.delay) {
    if (rule.trigger === 'AFTER_TIMEOUT') event.transitionTimeout = (rule.delay ?? 800) / 1000
    else delete event.transitionTimeout
  }
  if (rule.trigger !== original?.trigger || rule.key !== original.key) {
    if (pad)
      event.keyTrigger = {
        keyCodes: [rule.key ?? 0],
        triggerDevice:
          original?.trigger === 'GAMEPAD_BUTTON'
            ? old?.event.keyTrigger?.triggerDevice
            : 'UNKNOWN_CONTROLLER'
      }
    else if (rule.trigger === 'ON_KEY_DOWN')
      event.keyTrigger = { keyCodes: [rule.key ?? 13], triggerDevice: 'KEYBOARD' }
    else delete event.keyTrigger
  }
  return event
}
function writeRules(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: NodeChange,
  counter: { value: number },
  interactionsWritten: boolean
) {
  const edited = node.source.editedFields
  if (node.prototypeScroll) nc.scrollDirection = node.prototypeScroll
  else if (edited.includes('prototypeScroll')) delete nc.scrollDirection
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
    if (overlay.position) nc.overlayRelativePosition = { ...overlay.position }
    else if (edited.includes('prototypeOverlay')) delete nc.overlayRelativePosition
    nc.overlayBackgroundInteraction = overlay.outside ? 'CLOSE_ON_CLICK_OUTSIDE' : 'NONE'
    const prior = nc.overlayBackgroundAppearance
    nc.overlayBackgroundAppearance = {
      ...prior,
      backgroundType: overlay.dim ? 'SOLID_COLOR' : 'NONE',
      backgroundColor: { r: 0, g: 0, b: 0, ...prior?.backgroundColor, a: overlay.dim }
    }
  }
  if (interactionsWritten) return
  const rules = node.prototypeRules
  if (!rules.length && !edited.includes('prototypeRules')) return
  const prev = rulesOf(nc)
  if (JSON.stringify(prev) === JSON.stringify(rules)) return
  const raw = nc.prototypeInteractions ?? []
  const slots = new Set(prev.map((r) => r.slot))
  const retained = new Set(rules.map((r) => r.slot))
  const entries = rules.map((rule) => {
    const parsed = v.safeParse(advancedSchema, rule.slot === undefined ? null : raw[rule.slot])
    const old = parsed.success ? parsed.output : undefined
    const original = prev.find((r) => r.slot === rule.slot)
    if (old && JSON.stringify(original) === JSON.stringify(rule)) return old
    const event = writeEvent(rule, original, old)
    function write(
      a: PrototypeAction,
      prior?: v.InferOutput<typeof actionSchema>
    ): Record<string, unknown> {
      const initial = prior && readAction(prior, a.sourceIndex ?? 0)
      if (prior && JSON.stringify(initial) === JSON.stringify(a)) return prior
      const logic = writeLogic(context, a, write, prior)
      if (logic) return logic
      const direct = ['BACK', 'CLOSE', 'URL'].includes(a.kind)
      const connectionType = direct ? a.kind : 'INTERNAL_NODE'
      const out: Record<string, unknown> = { connectionType }
      if (prior?.connectionType === connectionType) Object.assign(out, prior)
      if (prior) updateMotion(out, a, initial)
      else Object.assign(out, motionFields(a))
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
  const result = raw.flatMap((r, i) => {
    if (!slots.has(i)) return [r]
    return retained.has(i) ? entries.splice(0, 1) : []
  })
  nc.prototypeInteractions = result.concat(entries)
}

/** Uneditable records are retained verbatim. Their embedded GUIDs may refer to another file. */
export function opaqueInteractionCount(node: SceneNode) {
  const raw = node.source.fig.rawNodeFields.prototypeInteractions
  if (node.type === 'SLIDE' || !Array.isArray(raw) || !raw.length) return 0
  const nc: NodeChange = { prototypeInteractions: raw }
  return raw.length - rulesOf(nc).length - Number(!!clickOf(nc))
}

function writeStart(node: SceneNode, nc: NodeChange) {
  if (
    node.prototypeStart != null &&
    (node.prototypeStart !== nc.prototypeStartingPoint?.name ||
      (node.prototypePosition != null &&
        node.prototypePosition !== nc.prototypeStartingPoint.position))
  ) {
    nc.prototypeStartingPoint = {
      ...nc.prototypeStartingPoint,
      position: node.prototypePosition ?? nc.prototypeStartingPoint?.position ?? '!',
      name: node.prototypeStart
    }
  } else if (node.prototypeStart === null && node.source.editedFields.includes('prototypeStart'))
    delete nc.prototypeStartingPoint
}

function updateMotion(out: Record<string, unknown>, a: PrototypeAction, initial?: PrototypeAction) {
  if (a.motion !== initial?.motion) out.transitionType = a.motion
  if (a.duration !== initial?.duration) out.transitionDuration = (a.duration ?? 300) / 1000
  if (a.easing !== initial?.easing) out.easingType = a.easing
  if (JSON.stringify(a.easingFunction) !== JSON.stringify(initial?.easingFunction))
    out.easingFunction = a.easingFunction
}
