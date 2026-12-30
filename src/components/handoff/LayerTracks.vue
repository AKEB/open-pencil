<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { clips, composition, clipLayers, placeClip } from '@/app/editor/handoff/composition'
import type { MotionKey } from '@/app/editor/handoff/timeline'
import { png } from '@/app/editor/handoff/versions'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'
const { id, ru, draft } = defineProps<{ id: string; ru: boolean; draft: MotionKey[] }>()
const emit = defineEmits<{ load: [keys: MotionKey[]] }>()
const store = useEditorStore()
const layers = useSceneComputed(() => clipLayers(store.graph, id))
const list = useSceneComputed(() => clips(store.graph, id))
const duration = computed(() => list.value.reduce((max, t) => Math.max(max, t.end), 0))
const selected = ref(''),
  start = ref(0),
  position = ref(0),
  image = ref(''),
  error = ref(false)
const current = computed(() => list.value.find((c) => c.node.id === selected.value))
const reduced = usePreferredReducedMotion()
let generation = 0
let raf = 0
function stop() {
  generation++
  cancelAnimationFrame(raf)
}
watch(
  [() => id, () => store.state.sceneVersion],
  () => {
    stop()
    image.value = ''
    position.value = 0
    if (!layers.value.some((n) => n.id === selected.value))
      selected.value = layers.value.at(0)?.id ?? ''
  },
  { immediate: true }
)
watch(
  [selected, current],
  () => {
    start.value = current.value?.start ?? 0
  },
  { flush: 'sync' }
)
onBeforeUnmount(stop)
function save(keys: MotionKey[] | null) {
  try {
    placeClip(store, id, selected.value, start.value, keys)
    error.value = false
  } catch {
    error.value = true
  }
}
async function preview(play: boolean) {
  stop()
  const job = generation
  try {
    const frame = store.graph.getNode(id)
    if (!frame) throw new Error('No frame')
    const track = composition(store.graph, id)
    const scale = Math.min(1, 768 / Math.max(1, frame.width, frame.height))
    const begin = performance.now()
    async function render() {
      if (job !== generation) return
      if (play)
        position.value =
          reduced.value === 'reduce'
            ? track.duration
            : Math.min(track.duration, Math.round(performance.now() - begin))
      const scene = track.seek(position.value)
      const bytes = await store.renderExportImage([id], scale, 'PNG', track.page, {
        scene,
        useAbsoluteBounds: true
      })
      if (!bytes) throw new Error('No image')
      const data = await png(bytes)
      if (job !== generation) return
      image.value = data
      error.value = false
      if (play && position.value < track.duration)
        raf = requestAnimationFrame(() => {
          void render().catch(() => {
            if (job === generation) error.value = true
          })
        })
    }
    await render()
  } catch {
    if (job === generation) error.value = true
  }
}
</script>
<template>
  <details v-if="layers.length" @toggle="!($event.target as HTMLDetailsElement).open && stop()">
    <summary>{{ ru ? 'Дорожки слоёв' : 'Layer tracks' }}</summary>
    <div class="grid gap-2">
      <small>{{
        ru
          ? 'Задайте ключи ниже и назначьте их слою. Положение в процентах от размера слоя. Просмотр без звука.'
          : 'Set keys below and assign to a layer. Offsets use its own size. Silent preview.'
      }}</small>
      <select
        v-model="selected"
        :aria-label="ru ? 'Слой анимации' : 'Animated layer'"
        class="w-full border"
      >
        <option v-for="layer in layers" :key="layer.id" :value="layer.id">{{ layer.name }}</option>
      </select>
      <label
        >{{ ru ? 'Начало в мс' : 'Start in ms'
        }}<AppNumberInput v-model="start" min="0" max="30000" class="w-full border"
      /></label>
      <button :disabled="!draft.length" @click="save(draft)">
        {{ ru ? 'Применить текущие ключи' : 'Use current keys' }}
      </button>
      <template v-if="current">
        <button @click="save(current.keys)">{{ ru ? 'Переместить клип' : 'Move clip' }}</button>
        <button @click="emit('load', current.keys)">
          {{ ru ? 'Загрузить ключи' : 'Load keys' }}
        </button>
        <button @click="save(null)">{{ ru ? 'Удалить клип' : 'Delete clip' }}</button>
      </template>
      <button
        v-for="clip in list"
        :key="clip.node.id"
        class="min-w-0 truncate text-start"
        @click="selected = clip.node.id"
      >
        {{ clip.node.name }} · {{ clip.start }}–{{ clip.end }} {{ ru ? 'мс' : 'ms' }}
        <span
          class="block h-1 bg-accent"
          :style="{
            marginLeft: (clip.start / duration) * 100 + '%',
            width: ((clip.end - clip.start) / duration) * 100 + '%'
          }"
        ></span>
      </button>
      <template v-if="duration">
        <input
          v-model.number="position"
          type="range"
          min="0"
          :max="duration"
          :aria-label="ru ? 'Время монтажа' : 'Layer time'"
          @input="stop"
          @change="preview(false)"
        />
        <span>{{ position }} / {{ duration }} {{ ru ? 'мс' : 'ms' }}</span>
        <button @click="preview(true)">{{ ru ? 'Просмотреть слои' : 'Preview layers' }}</button>
        <button @click="stop">{{ ru ? 'Остановить' : 'Stop layers' }}</button>
        <img
          v-if="image"
          :alt="ru ? 'Просмотр слоёв' : 'Layer preview'"
          :src="image"
          class="w-full"
        />
      </template>
      <p v-if="error" role="alert">
        {{
          ru
            ? 'Проверьте права, ключи и длительность до 30 секунд.'
            : 'Check access, keyframes and 30 second limit.'
        }}
      </p>
    </div>
  </details>
</template>
