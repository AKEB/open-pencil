<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, watch, ref, useTemplateRef, nextTick, onBeforeUnmount } from 'vue'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { hitTestPrototype } from '@open-pencil/scene-graph/hit-test'

import { useEditorStore } from '@/app/editor/active-store'
import { descendants, rulesFor, smartTween, type Step } from '@/app/editor/handoff/playback'
const props = defineProps<{
  graph: SceneGraph
  frame: SceneNode
  scale: number
  motion?: Step
  revision: number
  swaps: number
  beforeSwap?: SceneGraph
  hints: boolean
  active: boolean
}>()
const emit = defineEmits<{
  trigger: [n: SceneNode, event: string, explicit: boolean]
  scroll: [amount: number, dx: number, node: SceneNode]
  error: []
  ready: [id: string]
}>()
const store = useEditorStore()
const page = store.state.currentPageId
const reduced = usePreferredReducedMotion()
const image = useTemplateRef('image')
const previous = useTemplateRef('previous')
const url = ref('')
const last = ref('')
const bounds = computed(() => getAxisAlignedWorldBounds(props.frame, props.graph))
const held = new Set<string>()
function release(s: string) {
  if (held.delete(s)) URL.revokeObjectURL(s)
}
onBeforeUnmount(() => held.forEach(release))
const hints = computed(() => {
  void props.revision
  if (!props.hints || !props.active) return []
  const b = bounds.value
  return descendants(props.graph, props.frame)
    .filter((n) => rulesFor(props.graph, n).length)
    .map((n) => {
      const box = getAxisAlignedWorldBounds(n, props.graph)
      return {
        left: (box.x - b.x) * props.scale + 'px',
        top: (box.y - b.y) * props.scale + 'px',
        width: box.width * props.scale + 'px',
        height: box.height * props.scale + 'px'
      }
    })
})
const easing: Record<string, string> = {
  IN_CUBIC: 'ease-in',
  OUT_CUBIC: 'ease-out',
  INOUT_CUBIC: 'ease-in-out',
  LINEAR: 'linear'
}
watch(
  () => [props.frame, props.revision, props.swaps] as const,
  async ([n], old, cleanup) => {
    let stopped = false
    const animations: Animation[] = []
    cleanup(() => {
      stopped = true
      animations.forEach((a) => a.cancel())
      release(last.value)
      last.value = ''
    })
    const b = bounds.value
    const graph = props.graph
    const step = props.motion
    const animate = old?.[0]?.id !== n.id || old?.[2] !== props.swaps
    const kind = step?.motion ?? 'INSTANT_TRANSITION'
    const duration =
      animate && kind !== 'INSTANT_TRANSITION' && reduced.value !== 'reduce'
        ? Math.max(0, Math.min(step?.duration ?? 300, 10000))
        : 0
    async function render(scene: SceneGraph) {
      const bytes = await store.renderExportImage(
        [n.id],
        Math.min(Math.max(1, props.scale), 4096 / Math.max(b.width, b.height)),
        'PNG',
        page,
        { useAbsoluteBounds: true, scene }
      )
      if (stopped) return ''
      if (!bytes) throw Error('Frame unavailable')
      const src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
      held.add(src)
      const img = new Image()
      img.src = src
      await img.decode()
      if (stopped) {
        release(src)
        return ''
      }
      return src
    }
    try {
      const prior = old?.[2] !== props.swaps ? props.beforeSwap : undefined
      const start = prior?.getNode(n.id)
      const tween =
        duration &&
        kind === 'SMART_ANIMATE' &&
        old?.[0] &&
        (old[0].id !== n.id
          ? smartTween(graph, page, old[0], n)
          : start && smartTween(graph, page, start, n, prior))
      if (tween) {
        const started = performance.now()
        while (!stopped) {
          const t = Math.min(1, (performance.now() - started) / duration)
          if (t >= 1) break
          const k =
            step?.easing === 'LINEAR'
              ? t
              : step?.easing === 'IN_CUBIC'
                ? t ** 3
                : step?.easing === 'OUT_CUBIC'
                  ? 1 - (1 - t) ** 3
                  : t * t * (3 - 2 * t)
          const src = await render(tween(k))
          if (!src) return
          release(url.value)
          url.value = src
          await new Promise(requestAnimationFrame)
        }
      }
      if (stopped) return
      const src = await render(graph)
      if (!src) return
      last.value = url.value
      url.value = src
      await nextTick()
      if (stopped) return
      emit('ready', n.id)
      if (duration && !tween && image.value) {
        const side = kind.split('_FROM_')[1]
        const x = side === 'LEFT' ? -100 : side === 'RIGHT' ? 100 : 0
        const y = side === 'TOP' ? -100 : side === 'BOTTOM' ? 100 : 0
        const options = {
          duration,
          easing: easing[step?.easing ?? ''] ?? 'ease-in-out',
          fill: 'both' as const
        }
        animations.push(
          image.value.animate(
            side
              ? [{ transform: 'translate(' + x + '%,' + y + '%)' }, { transform: 'none' }]
              : [{ opacity: 0 }, { opacity: 1 }],
            options
          )
        )
        if (previous.value && (!side || kind.startsWith('PUSH')))
          animations.push(
            previous.value.animate(
              side
                ? [{ transform: 'none' }, { transform: 'translate(' + -x + '%,' + -y + '%)' }]
                : [{ opacity: 1 }, { opacity: 0 }],
              options
            )
          )
        await Promise.allSettled(animations.map((a) => a.finished))
        if (stopped) return
      }
      release(last.value)
      last.value = ''
    } catch {
      if (!stopped) emit('error')
    }
  },
  { immediate: true }
)
function hit(e: MouseEvent) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const b = bounds.value
  return (
    hitTestPrototype(
      props.graph,
      b.x + (e.clientX - r.left) / props.scale,
      b.y + (e.clientY - r.top) / props.scale,
      props.frame.id
    ) ?? props.frame
  )
}
let down: { x: number; y: number; node: SceneNode } | undefined
let hover: SceneNode | undefined
const swipe = ref<{ x: number; y: number }>()
const preview = ref('')
let generation = 0
function clearSwipe() {
  generation++
  if (preview.value) release(preview.value)
  preview.value = ''
  swipe.value = undefined
}
onBeforeUnmount(clearSwipe)
async function previewDrag(source: SceneNode) {
  const action = rulesFor(props.graph, source).find((rule) => rule.trigger === 'DRAG')?.actions[0]
  if (action?.kind !== 'NAVIGATE' || !action.target || reduced.value === 'reduce') return
  const frame = props.graph.getNode(action.target)
  if (!frame || frame.type !== 'FRAME' || !frame.visible || frame.internalOnly) return
  const request = ++generation
  try {
    const bytes = await store.renderExportImage(
      [frame.id],
      Math.min(1, 1440 / Math.max(frame.width, frame.height)),
      'PNG',
      page,
      { useAbsoluteBounds: true, scene: props.graph }
    )
    if (!bytes || request !== generation || !swipe.value) return
    const src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
    held.add(src)
    preview.value = src
  } catch {
    // A failed preview does not prevent navigation on release.
  }
}
function finishSwipe(event: PointerEvent) {
  const gesture = swipe.value,
    source = down?.node
  clearSwipe()
  down = undefined
  if (gesture && source && event.type === 'pointerup' && Math.hypot(gesture.x, gesture.y) >= 14)
    emit('trigger', source, 'DRAG', false)
}
let dragged = false
watch(
  () => [props.frame.id, props.active] as const,
  () => {
    if (down) dragged = true
    down = undefined
    clearSwipe()
    hover = undefined
  }
)
function press(e: PointerEvent) {
  if (!props.active || !e.isPrimary || e.button !== 0) return
  dragged = false
  down = { x: e.clientX, y: e.clientY, node: hit(e) }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  emit('trigger', down.node, 'ON_PRESS', false)
}
function leave() {
  if (props.active && hover) emit('trigger', hover, 'MOUSE_LEAVE', false)
  hover = undefined
}
function move(e: PointerEvent) {
  if (!props.active) return
  if (down) {
    const delta = down.y - e.clientY
    if (!dragged && Math.hypot(e.clientX - down.x, delta) > 7) {
      dragged = true
      let source: SceneNode | undefined = down.node
      while (source) {
        if (rulesFor(props.graph, source).some((rule) => rule.trigger === 'DRAG')) {
          swipe.value = { x: 0, y: 0 }
          void previewDrag(source)
          break
        }
        if (source.id === props.frame.id) break
        source = props.graph.getNode(source.parentId ?? '')
      }
    }
    if (swipe.value) {
      swipe.value = { x: e.clientX - down.x, y: e.clientY - down.y }
      return
    }
    if (dragged) {
      emit('scroll', delta / props.scale, (down.x - e.clientX) / props.scale, down.node)
      down.x = e.clientX
      down.y = e.clientY
    }
    return
  }
  if (e.pointerType === 'touch') return
  const n = hit(e)
  if (n === hover) return
  leave()
  hover = n
  emit('trigger', n, 'MOUSE_ENTER', false)
}
function click(e: MouseEvent) {
  if (props.active && !dragged) emit('trigger', hit(e), 'ON_CLICK', e.isTrusted)
  dragged = false
}
</script>
<template>
  <div
    class="relative shrink-0 touch-none overflow-hidden"
    :style="{ width: bounds.width * scale + 'px', height: bounds.height * scale + 'px' }"
    @click.stop="click"
    @pointerdown="press"
    @pointermove="move"
    @pointerleave="leave"
    @pointerup="finishSwipe"
    @pointercancel="finishSwipe"
    @wheel.prevent="
      active &&
      emit(
        'scroll',
        $event.shiftKey ? 0 : $event.deltaY / scale,
        ($event.deltaX || ($event.shiftKey ? $event.deltaY : 0)) / scale,
        hit($event)
      )
    "
  >
    <img
      v-if="last"
      ref="previous"
      :src="last"
      alt=""
      class="pointer-events-none absolute inset-0 size-full"
    />
    <img
      v-if="preview"
      :src="preview"
      alt=""
      draggable="false"
      class="pointer-events-none absolute inset-0 size-full"
    />
    <img
      v-if="url"
      ref="image"
      :style="
        swipe && reduced !== 'reduce'
          ? { transform: 'translate(' + swipe.x + 'px,' + swipe.y + 'px)' }
          : undefined
      "
      :src="url"
      :alt="frame.name"
      draggable="false"
      class="absolute inset-0 size-full cursor-pointer"
    />
    <div
      v-for="(style, i) in hints"
      :key="i"
      :style="style"
      class="pointer-events-none absolute rounded border-2 border-blue-500 bg-blue-400/25"
    />
  </div>
</template>
