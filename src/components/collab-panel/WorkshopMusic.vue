<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { WorkshopPlayer, type Track } from '@/app/collab/workshop-music'
import { useEditorStore } from '@/app/editor/active-store'

defineProps<{ ru: boolean }>()
const store = useEditorStore()
type State = Awaited<ReturnType<NonNullable<ReturnType<typeof cloudHandoff>>['music']>>
const state = ref<State>()
const busy = ref(false),
  listening = ref(false),
  failed = ref(false),
  track = ref<Track>('grove')
let context: AudioContext | undefined
let player: WorkshopPlayer | undefined
let generation = 0
function mute() {
  player?.stop()
  player = undefined
  listening.value = false
  if (context) void context.close()
  context = undefined
}
function close() {
  generation++
  state.value = undefined
  busy.value = false
  mute()
}
watch(() => store.getStorageBinding(), close, { flush: 'sync' })
onBeforeUnmount(close)
async function sync(action?: string) {
  const api = cloudHandoff(store)
  if (!api || busy.value) return
  busy.value = true
  const job = generation
  try {
    const next = await api.music(
      action
        ? {
            action,
            track: action === 'start' ? track.value : undefined,
            revision: state.value?.revision ?? null
          }
        : undefined
    )
    if (job !== generation) return
    player?.update(next)
    state.value = next
    failed.value = false
  } catch {
    if (job === generation) {
      mute()
      failed.value = true
      state.value = undefined
    }
  } finally {
    if (job === generation) busy.value = false
  }
}
async function listen() {
  if (listening.value) {
    mute()
    return
  }
  const job = generation
  try {
    context = new AudioContext()
    player = new WorkshopPlayer(context)
    listening.value = true
    await context.resume()
    if (job === generation && listening.value) await sync()
  } catch {
    if (job === generation) {
      mute()
      failed.value = true
    }
  }
}
onMounted(() => void sync())
useIntervalFn(() => {
  if (!document.hidden || listening.value) void sync()
}, 2000)
</script>
<template>
  <section class="grid gap-1 border-b border-border pb-2" data-test-id="workshop-music">
    <strong>{{ ru ? 'Музыка встречи' : 'Workshop music' }}</strong>
    <p v-if="failed" role="alert">{{ ru ? 'Музыка недоступна' : 'Music unavailable' }}</p>
    <template v-if="state">
      <p v-if="state.track">
        {{ state.track }} · {{ Math.floor(state.positionMs / 1000) }} s
        {{ state.running ? '▶' : 'Ⅱ' }}
      </p>
      <button v-if="state.track" :disabled="busy && !listening" @click="listen">
        {{ listening ? (ru ? 'Выключить у меня' : 'Mute for me') : ru ? 'Слушать' : 'Listen' }}
      </button>
      <fieldset v-if="state.manage" :disabled="busy" class="flex flex-wrap gap-2">
        <select v-model="track" :aria-label="ru ? 'Мелодия' : 'Track'">
          <option value="grove">Grove</option>
          <option value="rain">Rain</option>
        </select>
        <button @click="sync('start')">
          {{ ru ? 'Запустить для встречи' : 'Start for meeting' }}
        </button>
        <template v-if="state.track">
          <button v-if="state.running" @click="sync('pause')">
            {{ ru ? 'Пауза для всех' : 'Pause for everyone' }}
          </button>
          <button v-else @click="sync('resume')">
            {{ ru ? 'Продолжить для всех' : 'Resume for everyone' }}
          </button>
          <button @click="sync('stop')">{{ ru ? 'Завершить музыку' : 'End music' }}</button>
        </template>
      </fieldset>
    </template>
  </section>
</template>
