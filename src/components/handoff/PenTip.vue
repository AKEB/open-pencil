<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, ref } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'

defineProps<{ ru: boolean }>()
const editor = useEditorStore()
const drawing = computed(() => editor.state.activeTool === 'PENCIL')
const pressure = ref<{ low: number; high: number }>()
function sample(e: PointerEvent) {
  if (
    !drawing.value ||
    !editor.state.pencilNib ||
    e.pointerType !== 'pen' ||
    !e.buttons ||
    !editor.state.pencilState
  )
    return
  const value = Math.round(e.pressure * 100)
  const before = e.type === 'pointerdown' ? undefined : pressure.value
  pressure.value = {
    low: Math.min(value, before?.low ?? value),
    high: Math.max(value, before?.high ?? value)
  }
}
useEventListener(window, 'pointerdown', sample)
useEventListener(window, 'pointermove', sample)
const tip = computed(() => editor.state.pencilNib)
const stored = useSceneComputed(() => {
  if (editor.state.selectedIds.size !== 1) return null
  const [id] = editor.state.selectedIds
  const node = editor.graph.getNode(id)
  return node?.type === 'VECTOR' ? editor.readPencilNib(node) : null
})
function reuse() {
  if (!stored.value) return
  editor.setPencilNib(stored.value)
  editor.setTool('PENCIL')
}
function toggle() {
  editor.setPencilNib(tip.value ? null : { width: 16, ratio: 0.35, angle: 45 })
}
function set(field: 'width' | 'angle' | 'ratio' | 'response', e: Event) {
  if (tip.value)
    editor.setPencilNib({ ...tip.value, [field]: (e.target as HTMLInputElement).valueAsNumber })
}
function profile(index?: number, e?: Event) {
  const nib = tip.value
  if (!nib) return
  const radii = nib.profile?.slice() ?? [1, 0.8, 1, 0.8, 1, 0.8, 1, 0.8]
  if (index !== undefined && e) radii[index] = (e.target as HTMLInputElement).valueAsNumber
  editor.setPencilNib({ ...nib, profile: index === undefined && nib.profile ? undefined : radii })
}
const outline = computed(() =>
  tip.value?.profile
    ?.map((r, i) =>
      [50 + 45 * r * Math.cos((i * Math.PI) / 4), 50 + 45 * r * Math.sin((i * Math.PI) / 4)]
        .map((n) => n + '%')
        .join(' ')
    )
    .join(',')
)
</script>
<template>
  <div
    v-if="drawing || stored"
    data-test-id="pen-tip"
    class="grid gap-1 border-b border-border p-2 text-xs"
  >
    <button v-if="stored" @click="reuse">
      {{ ru ? 'Взять наконечник с линии' : 'Use nib from stroke' }}
    </button>
    <template v-if="drawing">
      <label
        ><input type="checkbox" :checked="!!tip" @change="toggle" />
        {{ ru ? 'Перо с нажимом' : 'Pressure nib' }}</label
      >
      <template v-if="tip">
        <small v-if="pressure" data-test-id="pressure-range"
          >{{ ru ? 'Нажим пера' : 'Pen pressure' }} · {{ pressure.low }}–{{ pressure.high }}%</small
        >
        <label
          >{{ ru ? 'Толщина' : 'Nib width' }} · {{ tip.width }} px<input
            type="range"
            class="w-full"
            min="1"
            max="128"
            :value="tip.width"
            @input="set('width', $event)"
        /></label>
        <label
          >{{ ru ? 'Пропорция' : 'Tip ratio' }} · {{ tip.ratio
          }}<input
            type="range"
            class="w-full"
            min="0.1"
            max="1"
            step="0.05"
            :value="tip.ratio"
            @input="set('ratio', $event)"
        /></label>
        <label
          >{{ ru ? 'Угол' : 'Angle' }} · {{ tip.angle }}°<input
            type="range"
            class="w-full"
            min="-180"
            max="180"
            :value="tip.angle"
            @input="set('angle', $event)"
        /></label>
        <label
          >{{ ru ? 'Кривая нажима' : 'Pressure exponent' }} · {{ tip.response ?? 1 }}
          <input
            type="range"
            class="w-full"
            min="0.25"
            max="3"
            step="0.05"
            :value="tip.response ?? 1"
            @input="set('response', $event)"
          />
          <small
            >{{ ru ? 'При половинном нажиме' : 'At half pressure' }} ·
            {{ (tip.width * (0.15 + 0.85 * 0.5 ** (tip.response ?? 1))).toFixed(1) }} px</small
          >
        </label>
        <label
          ><input type="checkbox" :checked="!!tip.profile" @change="profile()" />{{
            ru ? 'Свой контур' : 'Custom profile'
          }}</label
        >
        <div v-if="tip.profile" class="grid grid-cols-2 gap-1">
          <div
            class="col-span-2 mx-auto size-14 bg-current"
            :style="{
              clipPath: 'polygon(' + outline + ')',
              transform: 'rotate(' + tip.angle + 'deg) scaleY(' + tip.ratio + ')'
            }"
          ></div>
          <label v-for="(r, i) in tip.profile" :key="i"
            >{{ i * 45 }}° · {{ r
            }}<input
              class="w-full"
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              :value="r"
              @input="profile(i, $event)"
          /></label>
        </div>
        <small>{{
          ru
            ? 'Нажим применяется после завершения линии. Мышь даёт полный нажим.'
            : 'Pressure is applied when you finish the stroke. A mouse uses full pressure.'
        }}</small>
      </template>
    </template>
  </div>
</template>
