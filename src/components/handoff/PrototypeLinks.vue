<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { worldToScreen, screenToWorld, type ViewportTransform } from '@open-pencil/core/geometry'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { prototypeActions } from '@open-pencil/scene-graph/transfer'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { useEditorStore } from '@/app/editor/active-store'
import {
  retargetRules,
  screens,
  wireConnection,
  ruleConnection
} from '@/app/editor/handoff/prototype'
import { handoff } from '@/app/editor/handoff/rollout'
const props = defineProps<{ view: ViewportTransform }>()
const store = useEditorStore()
const frames = useSceneComputed(() => screens(store.graph, store.state.currentPageId))
const node = useSceneComputed(() => {
  const [id] = store.state.selectedIds
  const n = store.graph.getNode(id)
  let owner = n
  while (owner && !frames.value.some((f) => f.id === owner?.id))
    owner = store.graph.getNode(owner.parentId ?? '')
  return owner && n && store.state.selectedIds.size === 1
    ? {
        id: n.id,
        owner: owner.id,
        locked: n.locked,
        targets: new Set(
          Array.from(prototypeActions(n.prototypeRules))
            .filter((a) => ['NAVIGATE', 'OVERLAY', 'SWAP'].includes(a.kind))
            .map((a) => a.target)
        ),
        target: n.prototypeClick ?? ruleConnection(n)?.target,
        ...getAxisAlignedWorldBounds(n, store.graph)
      }
    : null
})
const origin = computed(
  () =>
    node.value &&
    worldToScreen(props.view, {
      x: node.value.x + node.value.width,
      y: node.value.y + node.value.height / 2
    })
)
const drag = ref<{ x: number; y: number } | null>(null)
const destination = computed(() => {
  if (drag.value) {
    const p = screenToWorld(props.view, drag.value)
    return frames.value.findLast((f) => {
      if (f.id === node.value?.owner) return false
      const b = getAxisAlignedWorldBounds(f, store.graph)
      return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height
    })
  }
  return frames.value.find((f) => f.id === node.value?.target)
})
const box = computed(() => {
  if (!destination.value) return
  const b = getAxisAlignedWorldBounds(destination.value, store.graph)
  return {
    ...worldToScreen(props.view, b),
    width: b.width * props.view.zoom,
    height: b.height * props.view.zoom
  }
})
const path = computed(() => {
  const a = origin.value
  const b =
    drag.value ?? (box.value ? { x: box.value.x, y: box.value.y + box.value.height / 2 } : null)
  if (!a || !b) return ''
  const dx = Math.max(45, Math.abs(a.x - b.x) * 0.4)
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y} ${b.x - dx} ${b.y} ${b.x} ${b.y}`
})
const secondaryTarget = ref('')
const secondary = computed(() => {
  const start = origin.value,
    selected = node.value
  if (!start || !selected) return []
  return frames.value.flatMap((f) => {
    if (f.id === selected.target || !selected.targets.has(f.id)) return []
    const b = getAxisAlignedWorldBounds(f, store.graph)
    const end = worldToScreen(props.view, { x: b.x, y: b.y + b.height / 2 })
    const gap = Math.max(45, Math.abs(start.x - end.x) * 0.4)
    return [
      {
        id: f.id,
        d: `M ${start.x} ${start.y} C ${start.x + gap} ${start.y} ${end.x - gap} ${end.y} ${end.x} ${end.y}`
      }
    ]
  })
})
const active = ref(false)
const deleting = ref(false)
useOverlayOpen(() => active.value || !!drag.value || deleting.value)
useEventListener(window, 'keyup', (e: KeyboardEvent) => {
  if (['Delete', 'Backspace'].includes(e.key)) deleting.value = false
})
useEventListener(window, 'blur', () => {
  deleting.value = false
  drag.value = null
  active.value = false
})
function selectLink(event: PointerEvent) {
  ;(event.currentTarget as SVGPathElement).focus({ preventScroll: true })
  active.value = true
}
useEventListener(
  window,
  'keydown',
  (event: KeyboardEvent) => {
    if (active.value && ['Delete', 'Backspace'].includes(event.key)) {
      event.stopImmediatePropagation()
      event.preventDefault()
      deleting.value = true
      if (node.value && !drag.value) wireConnection(store, node.value.id, null)
      active.value = false
      return
    }
    if ((drag.value || active.value) && event.key === 'Escape') {
      active.value = false
      event.stopPropagation()
      event.preventDefault()
      drag.value = null
    }
  },
  { capture: true }
)
function point(e: PointerEvent) {
  const rect = (e.currentTarget as SVGCircleElement).ownerSVGElement!.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}
function begin(e: PointerEvent, sourceTarget = '') {
  secondaryTarget.value = sourceTarget
  if (e.button !== 0) return
  active.value = false
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  drag.value = point(e)
}
function drop(e: PointerEvent) {
  if (!drag.value) return
  drag.value = point(e)
  const moved =
    origin.value && Math.hypot(origin.value.x - drag.value.x, origin.value.y - drag.value.y) > 5
  const target = moved && destination.value
  drag.value = null
  if (
    target &&
    node.value &&
    target.id !== node.value.id &&
    handoff.edit &&
    resolveEditorProfile(store.state).edits
  ) {
    const current = store.graph.getNode(node.value.id)
    if (!current || current.locked) return
    if (secondaryTarget.value) {
      const rules = retargetRules(current, secondaryTarget.value, target.id)
      if (rules)
        store.updateNodeWithUndo(current.id, { prototypeRules: rules }, 'Retarget interaction')
    } else wireConnection(store, node.value.id, target.id)
  }
}
watch(
  () => [node.value?.id, node.value?.target] as const,
  () => {
    active.value = false
    drag.value = null
  }
)
</script>
<template>
  <svg v-if="origin" class="pointer-events-none absolute inset-0 size-full text-accent">
    <path
      v-for="line in secondary"
      :key="line.id"
      :d="line.d"
      data-test-id="prototype-secondary"
      :style="{
        pointerEvents:
          handoff.edit && !node?.locked && resolveEditorProfile(store.state).edits
            ? 'stroke'
            : 'none'
      }"
      class="cursor-crosshair touch-none"
      @pointerdown.stop.prevent="begin($event, line.id)"
      @pointermove="drag && (drag = point($event))"
      @pointerup.stop="drop"
      @pointercancel="drag = null"
      @lostpointercapture="drag = null"
      stroke="currentColor"
      stroke-width="2"
      stroke-dasharray="6 3"
      fill="none"
    />
    <rect v-if="box" v-bind="box" fill="none" stroke="currentColor" stroke-width="2" />
    <path v-if="path" :d="path" stroke="currentColor" :stroke-width="active ? 4 : 2" fill="none" />
    <path
      v-if="path && !drag && handoff.edit && resolveEditorProfile(store.state).edits"
      :d="path"
      data-test-id="prototype-link"
      stroke="transparent"
      stroke-width="16"
      fill="none"
      tabindex="0"
      class="cursor-pointer outline-none"
      style="pointer-events: stroke"
      @pointerdown.stop.prevent="selectLink"
      @focus="active = true"
      @blur="active = false"
    />
    <path
      v-if="box && !drag"
      :d="`M ${box.x - 8} ${box.y + box.height / 2 - 5} l 8 5 -8 5`"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
    />
    <circle
      v-if="box && !drag"
      :cx="box.x"
      :cy="box.y + box.height / 2"
      r="4"
      fill="currentColor"
    />
    <circle
      v-if="handoff.edit && resolveEditorProfile(store.state).edits"
      data-test-id="prototype-handle"
      :cx="origin.x"
      :cy="origin.y"
      r="6"
      stroke="white"
      stroke-width="2"
      fill="currentColor"
      class="pointer-events-auto cursor-crosshair touch-none"
      @pointerdown.stop.prevent="begin"
      @pointermove="drag && (drag = point($event))"
      @pointerup.stop="drop"
      @pointercancel="drag = null"
      @lostpointercapture="drag = null"
    />
  </svg>
</template>
