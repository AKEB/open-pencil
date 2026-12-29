<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
type Motion = NonNullable<SceneNode['prototypeMotion']>
import { parameters } from '@/app/editor/handoff/transition'
const { value, ru } = defineProps<{ value?: Partial<Motion> | null; ru: boolean }>()
const emit = defineEmits<{ change: [v: Motion] }>()
const motion = computed(() => value?.motion ?? 'INSTANT_TRANSITION')
const type = computed(() => motion.value.split('_FROM_')[0])
const side = computed(() => motion.value.split('_FROM_')[1] ?? 'RIGHT')
function update(
  t = type.value,
  d = side.value,
  ms = value?.duration ?? 300,
  easing = value?.easing ?? 'INOUT_CUBIC',
  curve = easing === value?.easing ? value?.easingFunction : undefined
) {
  emit('change', {
    motion: ['SLIDE', 'PUSH'].includes(t) ? t + '_FROM_' + d : t,
    duration: Math.max(0, Math.min(10000, ms)),
    easing,
    easingFunction:
      curve ?? (parameters(easing).length ? parameters(easing).map((f) => f[3]) : undefined)
  })
}
function change(index: number, number: number) {
  const fields = parameters(value?.easing)
  const curve = fields.map(([, min, max, fallback], i) => {
    const v = i === index ? number : value?.easingFunction?.[i]
    return v !== undefined && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
  })
  update(type.value, side.value, value?.duration, value?.easing, curve)
}
function caption(key: string) {
  const labels: Record<string, string> = {
    Stiffness: 'Жёсткость',
    Damping: 'Затухание',
    Mass: 'Масса'
  }
  return ru ? (labels[key] ?? key) : key
}
</script>
<template>
  <div class="grid gap-2">
    <label
      >{{ ru ? 'Переход' : 'Transition'
      }}<select
        data-test-id="prototype-motion"
        :aria-label="ru ? 'Переход' : 'Transition'"
        :value="type"
        @change="update(($event.target as HTMLSelectElement).value)"
      >
        <option value="INSTANT_TRANSITION">{{ ru ? 'Мгновенно' : 'Instant' }}</option>
        <option value="DISSOLVE">{{ ru ? 'Растворение' : 'Dissolve' }}</option>
        <option value="SLIDE">{{ ru ? 'Сдвиг' : 'Slide' }}</option>
        <option value="PUSH">{{ ru ? 'Выталкивание' : 'Push' }}</option>
        <option value="SMART_ANIMATE">{{ ru ? 'Умная анимация' : 'Smart Animate' }}</option>
      </select></label
    >
    <label v-if="['SLIDE', 'PUSH'].includes(type)"
      >{{ ru ? 'Направление' : 'Direction' }}
      <select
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
      </select></label
    >
    <template v-if="type !== 'INSTANT_TRANSITION'">
      <label
        >{{ ru ? 'Длительность, мс' : 'Duration, ms' }}
        <input
          type="number"
          min="0"
          max="10000"
          step="50"
          :value="value?.duration ?? 300"
          :aria-label="ru ? 'Длительность' : 'Duration'"
          @change="update(type, side, Number(($event.target as HTMLInputElement).value))"
      /></label>
      <label
        >{{ ru ? 'Плавность' : 'Easing' }}
        <select
          :aria-label="ru ? 'Плавность' : 'Easing'"
          :value="value?.easing ?? 'INOUT_CUBIC'"
          @change="update(type, side, value?.duration, ($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="(name, k) in {
              LINEAR: ru ? 'Равномерно' : 'Linear',
              IN_CUBIC: ru ? 'Ускорение' : 'Ease in',
              OUT_CUBIC: ru ? 'Замедление' : 'Ease out',
              INOUT_CUBIC: ru ? 'Ускорение и замедление' : 'Ease in/out',
              CUSTOM_CUBIC: ru ? 'Кривая Безье' : 'Cubic Bézier',
              CUSTOM_SPRING: ru ? 'Пружина' : 'Spring'
            }"
            :key="k"
            :value="k"
          >
            {{ name }}
          </option>
        </select></label
      >
    </template>
    <div
      v-if="type !== 'INSTANT_TRANSITION' && parameters(value?.easing).length"
      class="grid grid-cols-2 gap-1"
    >
      <label v-for="([title, min, max, fallback], i) in parameters(value?.easing)" :key="title"
        >{{ caption(title) }}
        <input
          type="number"
          :min="min"
          :max="max"
          step="0.01"
          class="w-full bg-transparent"
          :value="value?.easingFunction?.[i] ?? fallback"
          @change="change(i, ($event.target as HTMLInputElement).valueAsNumber)"
        />
      </label>
    </div>
  </div>
</template>
