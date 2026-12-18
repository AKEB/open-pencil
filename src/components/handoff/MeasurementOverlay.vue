<script setup lang="ts">
import { computed, ref } from 'vue'

import { worldToScreen, type ViewportTransform } from '@open-pencil/core/geometry'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { notes, categories } from '@/app/editor/handoff/annotations'
import { anchors, dimension, measures, field } from '@/app/editor/handoff/measure'
const props = defineProps<{ view: ViewportTransform }>()
const store = useEditorStore()
const dimensions = computed(() => {
  const g = store.graph,
    page = store.state.currentPageId,
    targets = anchors(g, page, store.state.sceneVersion)
  const lines = []
  for (const n of g.getAllNodes()) {
    if (!field(n, 'measures') || g.pageOf(n.id) !== page) continue
    for (const m of measures(n)) {
      const d = dimension(g, n, m, targets)
      if (d) lines.push(d)
    }
  }
  return lines
})
const lines = computed(() =>
  dimensions.value.map((d) => {
    const a = worldToScreen(props.view, d.from),
      b = worldToScreen(props.view, d.to)
    const dx = !d.horizontal && !d.gap ? -16 : 0,
      dy = d.horizontal && !d.gap ? -16 : 0
    return { x: a.x + dx, y: a.y + dy, u: b.x + dx, v: b.y + dy, h: d.horizontal, value: d.value }
  })
)
const drag = ref<{
  id: string
  key: string
  x: number
  y: number
  dx: number
  dy: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  pointer: number
}>()
const writable = computed(
  () => !store.state.hostRestrictions.readOnly && store.state.hostRestrictions.layerEdits === 'all'
)
const callouts = useSceneComputed(() => {
  const g = store.graph
  const list = []
  const palette = categories(g)
  for (const id of store.state.selectedIds) {
    const n = g.getNode(id)
    if (!n || !n.visible || g.pageOf(id) !== store.state.currentPageId) continue
    const b = getAxisAlignedWorldBounds(n, g)
    const p = worldToScreen(props.view, { x: b.x + b.width, y: b.y })
    let index = 0
    for (const [key, note] of notes(n)) {
      const offset = note.offset ?? { x: 12, y: index * 64 }
      index++
      const move = drag.value?.key === key && drag.value.id === id ? drag.value : undefined
      list.push({
        id,
        key,
        p,
        offset,
        text: note.text || note.pins.join(', '),
        color: palette.get(note.category)?.color ?? '#7254d5',
        left: p.x + offset.x * props.view.zoom + (move?.dx ?? 0),
        top: p.y + offset.y * props.view.zoom + (move?.dy ?? 0)
      })
    }
  }
  return list
})
function start(e: PointerEvent, id: string, key: string) {
  if (!writable.value || !key.startsWith('note:') || e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  const area = el.parentElement?.getBoundingClientRect()
  if (!area || drag.value) return
  const bounds = el.getBoundingClientRect()
  el.setPointerCapture(e.pointerId)
  drag.value = {
    id,
    key,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    pointer: e.pointerId,
    minX: area.left - bounds.left + 6,
    maxX: area.right - bounds.right - 6,
    minY: area.top - bounds.top + 6,
    maxY: area.bottom - bounds.bottom - 6
  }
}
function move(e: PointerEvent) {
  const d = drag.value
  if (d && d.pointer === e.pointerId) {
    d.dx = Math.max(d.minX, Math.min(d.maxX, e.clientX - d.x))
    d.dy = Math.max(d.minY, Math.min(d.maxY, e.clientY - d.y))
  }
}
function finish(e: PointerEvent) {
  if (drag.value?.pointer !== e.pointerId) return
  const d = drag.value
  drag.value = undefined
  if (!d || !writable.value || Math.hypot(d.dx, d.dy) < 3) return
  const item = callouts.value.find((i) => i.id === d.id && i.key === d.key)
  const node = store.graph.getNode(d.id)
  const note = node && notes(node).get(d.key)
  if (!note || !item) return
  const offset = {
    x: item.offset.x + d.dx / props.view.zoom,
    y: item.offset.y + d.dy / props.view.zoom
  }
  store.writeHandoff([
    { id: d.id, key: `note:${d.key.slice(5)}`, value: JSON.stringify({ ...note, offset }) }
  ])
}
</script>
<template>
  <svg
    v-if="lines.length"
    data-test-id="dev-dimensions"
    class="pointer-events-none absolute inset-0 size-full"
    aria-hidden="true"
  >
    <g v-for="(l, i) of lines" :key="i" stroke="#8b5cf6" stroke-width="1.5">
      <line :x1="l.x" :y1="l.y" :x2="l.u" :y2="l.v" />
      <path
        :d="
          l.h
            ? 'M' + l.x + ' ' + (l.y - 5) + 'v10 M' + l.u + ' ' + (l.v - 5) + 'v10'
            : 'M' + (l.x - 5) + ' ' + l.y + 'h10 M' + (l.u - 5) + ' ' + l.v + 'h10'
        "
      />
      <g :transform="'translate(' + (l.x + l.u) / 2 + ' ' + (l.y + l.v) / 2 + ')'">
        <rect x="-25" y="-9" width="50" height="18" rx="5" fill="#6d28d9" stroke="none" />
        <text fill="white" stroke="none" font-size="11" text-anchor="middle" y="4">
          {{ l.value }}
        </text>
      </g>
    </g>
  </svg>
  <div v-if="callouts.length" class="pointer-events-none absolute inset-0 overflow-hidden">
    <template v-for="c in callouts" :key="c.id + c.key">
      <svg class="absolute inset-0 size-full">
        <line
          :x1="c.p.x"
          :y1="c.p.y"
          :x2="c.left"
          :y2="c.top + 12"
          :stroke="c.color"
          stroke-width="2"
        />
      </svg>
      <div
        data-test-id="note-callout"
        :title="c.text"
        class="absolute line-clamp-3 w-44 rounded border-l-4 bg-panel p-1 text-xs text-surface shadow-md"
        :class="
          writable && c.key.startsWith('note:')
            ? 'pointer-events-auto cursor-grab touch-none select-none'
            : ''
        "
        :style="{
          left: c.left + 'px',
          top: c.top + 'px',
          borderColor: c.color,
          overflowWrap: 'anywhere'
        }"
        @pointerdown.stop="start($event, c.id, c.key)"
        @pointermove.stop="move"
        @pointerup.stop="finish"
        @pointercancel="drag = undefined"
      >
        {{ c.text }}
      </div>
    </template>
  </div>
</template>
