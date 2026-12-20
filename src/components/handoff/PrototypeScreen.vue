<script setup lang="ts">
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import { computed, watch, ref, useTemplateRef, nextTick, onBeforeUnmount } from 'vue'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { hitTestPrototype } from '@open-pencil/scene-graph/hit-test'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { useEditorStore } from '@/app/editor/active-store'
import { formRegions } from '@/app/editor/handoff/fields'
import { descendants, rulesFor, smartTween, type Step } from '@/app/editor/handoff/playback'
import { playFrames, progress, timing } from '@/app/editor/handoff/transition'

import PlaybackTable from './PlaybackTable.vue'
const {
  graph: inputGraph,
  frame: inputFrame,
  scale: inputScale,
  motion: inputMotion,
  revision: inputRevision,
  swaps: inputSwaps,
  beforeSwap: inputBeforeSwap,
  hints: inputHints,
  active: inputActive
} = defineProps<{
  answers: Readonly<Record<number, string>>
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
  answer: [slot: number, value: string]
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
const bounds = computed(() => getAxisAlignedWorldBounds(inputFrame, inputGraph))
const inputs = computed(() => {
  void inputRevision
  return formRegions(inputGraph, inputFrame)
})
const held = new Set<string>()
function release(s: string) {
  if (held.delete(s)) URL.revokeObjectURL(s)
}
onBeforeUnmount(() => held.forEach(release))
const hints = computed(() => {
  void inputRevision
  if (!inputHints || !inputActive) return []
  const b = bounds.value
  return descendants(inputGraph, inputFrame)
    .filter((n) => rulesFor(inputGraph, n).length)
    .map((n) => {
      const box = getAxisAlignedWorldBounds(n, inputGraph)
      return {
        left: (box.x - b.x) * inputScale + 'px',
        top: (box.y - b.y) * inputScale + 'px',
        width: box.width * inputScale + 'px',
        height: box.height * inputScale + 'px'
      }
    })
})
watch(
  () => [inputFrame, inputRevision, inputSwaps] as const,
  async ([n], old, cleanup) => {
    const playback = new AbortController()
    let stopped = false
    const animations: Animation[] = []
    cleanup(() => {
      playback.abort()
      stopped = true
      animations.forEach((a) => a.cancel())
      release(last.value)
      last.value = ''
    })
    const b = bounds.value
    const graph = inputGraph
    const step = inputMotion
    const animate = old?.[0]?.id !== n.id || old?.[2] !== inputSwaps
    const kind = step?.motion ?? 'INSTANT_TRANSITION'
    function motionDuration() {
      return animate && kind !== 'INSTANT_TRANSITION' && reduced.value !== 'reduce'
        ? Math.max(0, Math.min(step?.duration ?? 300, 10000))
        : 0
    }
    const duration = motionDuration()
    async function render(scene: SceneGraph) {
      const bytes = await store.renderExportImage(
        [n.id],
        Math.min(Math.max(1, inputScale), 4096 / Math.max(b.width, b.height)),
        'PNG',
        page,
        { useAbsoluteBounds: true, scene }
      )
      if (stopped) return ''
      if (!bytes) throw new Error('Frame unavailable')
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
    async function playTween(tween: (k: number) => SceneGraph) {
      await playFrames({
        duration,
        signal: playback.signal,
        render: (t) => render(tween(progress(t, step))),
        release,
        publish: (src) => {
          release(url.value)
          url.value = src
        }
      })
    }
    async function transition() {
      if (!image.value) return
      const side = kind.split('_FROM_')[1]
      const x = 100 * (Number(side === 'RIGHT') - Number(side === 'LEFT'))
      const y = 100 * (Number(side === 'BOTTOM') - Number(side === 'TOP'))
      const options = {
        duration,
        easing: timing(step),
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
    }
    function prepareTween() {
      const prior = old?.[2] !== inputSwaps ? inputBeforeSwap : undefined
      const start = prior?.getNode(n.id)
      return (
        duration &&
        kind === 'SMART_ANIMATE' &&
        old?.[0] &&
        (old[0].id !== n.id
          ? smartTween(graph, page, old[0], n)
          : start && smartTween(graph, page, start, n, prior))
      )
    }
    try {
      const tween = prepareTween()
      if (tween) await playTween(tween)
      if (stopped) return
      const src = await render(graph)
      if (!src) return
      last.value = url.value
      url.value = src
      await nextTick()
      if (stopped) return
      emit('ready', n.id)
      if (duration && !tween) await transition()
      if (stopped) return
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
      inputGraph,
      b.x + (e.clientX - r.left) / inputScale,
      b.y + (e.clientY - r.top) / inputScale,
      inputFrame.id
    ) ?? inputFrame
  )
}
let down: { pointerId: number; x: number; y: number; node: SceneNode } | undefined
let hover: SceneNode | undefined
const swipe = ref<Vector>()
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
  const action = rulesFor(inputGraph, source).find((rule) => rule.trigger === 'DRAG')?.actions[0]
  if (action?.kind !== 'NAVIGATE' || !action.target || reduced.value === 'reduce') return
  const frame = inputGraph.getNode(action.target)
  if (!frame || frame.type !== 'FRAME' || !frame.visible || frame.internalOnly) return
  const request = ++generation
  try {
    const bytes = await store.renderExportImage(
      [frame.id],
      Math.min(1, 1440 / Math.max(frame.width, frame.height)),
      'PNG',
      page,
      { useAbsoluteBounds: true, scene: inputGraph }
    )
    if (!bytes || request !== generation || !swipe.value) return
    const src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
    held.add(src)
    preview.value = src
  } catch {
    if (request === generation) preview.value = ''
  }
}
function finishSwipe(event: PointerEvent) {
  if (down?.pointerId !== event.pointerId) return
  if (event.type !== 'pointerup') dragged = true
  const gesture = swipe.value,
    source = down?.node
  clearSwipe()
  down = undefined
  if (source && !dragged && event.type === 'pointerup' && inputActive) {
    let layer: SceneNode | undefined = source
    while (layer) {
      if (rulesFor(inputGraph, layer).some((rule) => rule.trigger === 'MOUSE_UP')) {
        dragged = true
        emit('trigger', source, 'MOUSE_UP', event.isTrusted)
        return
      }
      if (layer.id === inputFrame.id) break
      layer = inputGraph.getNode(layer.parentId ?? '')
    }
  }
  if (gesture && source && event.type === 'pointerup' && Math.hypot(gesture.x, gesture.y) >= 14)
    emit('trigger', source, 'DRAG', false)
}
let dragged = false
useEventListener(window, 'blur', () => {
  if (down) dragged = true
  down = undefined
  hover = undefined
  clearSwipe()
})
watch(
  () => [inputFrame.id, inputActive] as const,
  () => {
    if (down) dragged = true
    down = undefined
    clearSwipe()
    hover = undefined
  }
)
function press(e: PointerEvent) {
  if (down && down.pointerId !== e.pointerId) {
    down = undefined
    dragged = true
    clearSwipe()
    return
  }
  if (!inputActive || !e.isPrimary || e.button !== 0) return
  dragged = false
  down = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, node: hit(e) }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  emit('trigger', down.node, 'ON_PRESS', false)
}
function leave() {
  if (inputActive && hover) emit('trigger', hover, 'MOUSE_LEAVE', false)
  hover = undefined
}
function move(e: PointerEvent) {
  if (!inputActive) return
  if (down) {
    if (down.pointerId !== e.pointerId) return
    const delta = down.y - e.clientY
    if (!dragged && Math.hypot(e.clientX - down.x, delta) > 7) {
      dragged = true
      let source: SceneNode | undefined = down.node
      while (source) {
        if (rulesFor(inputGraph, source).some((rule) => rule.trigger === 'DRAG')) {
          swipe.value = { x: 0, y: 0 }
          void previewDrag(source)
          break
        }
        if (source.id === inputFrame.id) break
        source = inputGraph.getNode(source.parentId ?? '')
      }
    }
    if (swipe.value) {
      swipe.value = { x: e.clientX - down.x, y: e.clientY - down.y }
      return
    }
    if (dragged) {
      emit('scroll', delta / inputScale, (down.x - e.clientX) / inputScale, down.node)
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
  if (inputActive && !dragged) emit('trigger', hit(e), 'ON_CLICK', e.isTrusted)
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
    @lostpointercapture="finishSwipe"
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
    <template v-for="(box, i) in inputs" :key="frame.id + '/' + i">
      <PlaybackTable
        v-if="box.rows"
        :box="box"
        :rows="box.rows"
        @answer="(slot, value) => emit('answer', slot, value)"
      />
      <input
        v-else
        :disabled="!active"
        type="text"
        autocomplete="off"
        spellcheck="false"
        maxlength="128"
        v-bind="box.slot ? { value: answers[box.slot] ?? '' } : {}"
        @input="box.slot && emit('answer', box.slot, ($event.target as HTMLInputElement).value)"
        :aria-label="'Demo ' + (i + 1)"
        class="absolute bg-transparent"
        :style="{ left: box.x + '%', top: box.y + '%', width: box.w + '%', height: box.h + '%' }"
        @click.stop
        @pointerdown.stop
        @pointerup.stop
        @pointermove.stop
        @keydown.stop
      />
    </template>
    <div
      v-for="(style, i) in hints"
      :key="i"
      :style="style"
      class="pointer-events-none absolute rounded border-2 border-accent bg-accent/25"
    />
  </div>
</template>
