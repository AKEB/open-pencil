<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'
defineProps<{ ru: boolean }>()
const store = useEditorStore()
type State = Awaited<ReturnType<NonNullable<ReturnType<typeof cloudHandoff>>['timer']>>
const timer = ref<State>()
const busy = ref(false),
  failed = ref(false),
  duration = ref(300)
const now = ref(Date.now()),
  received = ref(now.value)
let active = true
const remaining = computed(() => {
  const data = timer.value
  if (!data) return 0
  const elapsed = data.running ? Math.max(0, Math.floor((now.value - received.value) / 1000)) : 0
  return Math.max(0, data.remaining - elapsed)
})
async function sync(action?: string) {
  const api = cloudHandoff(store)
  if (!api || busy.value) return
  busy.value = true
  try {
    const next = await api.timer(
      action
        ? {
            action,
            revision: timer.value?.revision ?? null,
            seconds: action === 'start' ? duration.value : undefined
          }
        : undefined
    )
    if (!active) return
    received.value = Date.now()
    now.value = received.value
    timer.value = next
    failed.value = false
  } catch {
    timer.value = undefined
    failed.value = true
  } finally {
    busy.value = false
  }
}
onMounted(() => void sync())
onBeforeUnmount(() => {
  active = false
})
useIntervalFn(() => {
  now.value = Date.now()
}, 500)
useIntervalFn(() => {
  if (!document.hidden) void sync()
}, 4000)
</script>
<template>
  <section class="grid gap-1 border-b border-border pb-2" data-test-id="workshop-clock">
    <div v-if="failed" role="status">
      {{ ru ? 'Таймер недоступен. Обновляем…' : 'Timer unavailable. Refreshing…' }}
    </div>
    <template v-if="timer">
      <strong
        >{{ ru ? 'Общий таймер' : 'Shared timer' }}
        <span role="timer"
          >{{ Math.floor(remaining / 60) }}:{{ String(remaining % 60).padStart(2, '0') }}</span
        ></strong
      >
      <small v-if="remaining && !timer.running">{{ ru ? 'Пауза' : 'Paused' }}</small>
      <fieldset v-if="timer.manage" :disabled="busy" class="flex flex-wrap gap-2">
        <template v-if="remaining">
          <button @click="sync(timer.running ? 'pause' : 'resume')">
            {{ timer.running ? (ru ? 'Пауза' : 'Pause') : ru ? 'Продолжить' : 'Resume' }}
          </button>
          <button @click="sync('extend')">{{ ru ? '+1 мин' : '+1 min' }}</button>
          <button @click="sync('stop')">{{ ru ? 'Завершить' : 'Stop' }}</button>
        </template>
        <template v-else>
          <label
            >{{ ru ? 'Секунды' : 'Seconds' }}
            <AppNumberInput v-model="duration" class="w-16" min="1" max="7200"
          /></label>
          <button
            :disabled="!Number.isInteger(duration) || duration < 1 || duration > 7200"
            @click="sync('start')"
          >
            {{ ru ? 'Запустить таймер' : 'Start timer' }}
          </button>
        </template>
      </fieldset>
    </template>
  </section>
</template>
