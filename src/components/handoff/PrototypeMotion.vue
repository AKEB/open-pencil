<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
type Motion = NonNullable<SceneNode['prototypeMotion']>
const props = defineProps<{ value?: Partial<Motion> | null; ru: boolean }>()
const emit = defineEmits<{ change: [v: Motion] }>()
const motion = computed(() => props.value?.motion ?? 'INSTANT_TRANSITION')
const type = computed(() => motion.value.split('_FROM_')[0])
const side = computed(() => motion.value.split('_FROM_')[1] ?? 'RIGHT')
function update(
  t = type.value,
  d = side.value,
  ms = props.value?.duration ?? 300,
  easing = props.value?.easing ?? 'INOUT_CUBIC'
) {
  emit('change', {
    motion: ['SLIDE', 'PUSH'].includes(t) ? t + '_FROM_' + d : t,
    duration: Math.max(0, Math.min(10000, ms)),
    easing
  })
}
</script>
<template>
  <div class="grid gap-1">
    <select
      data-test-id="prototype-motion"
      :aria-label="ru ? 'Переход' : 'Transition'"
      :value="type"
      @change="update(($event.target as HTMLSelectElement).value)"
    >
      <option value="INSTANT_TRANSITION">{{ ru ? 'Мгновенно' : 'Instant' }}</option>
      <option value="DISSOLVE">{{ ru ? 'Растворение' : 'Dissolve' }}</option>
      <option value="SLIDE">{{ ru ? 'Сдвиг' : 'Slide' }}</option>
      <option value="PUSH">{{ ru ? 'Выталкивание' : 'Push' }}</option>
      <option value="SMART_ANIMATE">Smart Animate</option>
    </select>
    <select
      v-if="['SLIDE', 'PUSH'].includes(type)"
      :value="side"
      :aria-label="ru ? 'Откуда' : 'From'"
      @change="update(type, ($event.target as HTMLSelectElement).value)"
    >
      <option
        v-for="(label, key) in { LEFT: '→', RIGHT: '←', TOP: '↓', BOTTOM: '↑' }"
        :key="key"
        :value="key"
      >
        {{ label }}
      </option>
    </select>
    <div v-if="type !== 'INSTANT_TRANSITION'" class="flex items-center gap-1">
      <input
        class="w-16"
        type="number"
        min="0"
        max="10000"
        step="50"
        :value="value?.duration ?? 300"
        :aria-label="ru ? 'Длительность' : 'Duration'"
        @change="update(type, side, Number(($event.target as HTMLInputElement).value))"
      />ms
      <select
        class="flex-1"
        aria-label="Easing"
        :value="value?.easing ?? 'INOUT_CUBIC'"
        @change="update(type, side, value?.duration, ($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="(name, k) in {
            LINEAR: 'Linear',
            IN_CUBIC: 'Ease in',
            OUT_CUBIC: 'Ease out',
            INOUT_CUBIC: 'Ease in/out'
          }"
          :key="k"
          :value="k"
        >
          {{ name }}
        </option>
      </select>
    </div>
  </div>
</template>
