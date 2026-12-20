<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { layerKey } from '@/app/editor/handoff/revision'
import { creditLayers, savedLayerChanges } from '@/app/editor/handoff/saved-changes'

const { id, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const open = ref(false)
const track = ref(false)
const changed = shallowRef<ReturnType<typeof creditLayers>>()
const unavailable = ref(false)
const comparing = ref(false)
const refresh = ref(0)
const layer = useSceneComputed(() => {
  const node = store.graph.getNode(id)
  return node ? layerKey(node) : null
})
type Remote = NonNullable<ReturnType<typeof cloudHandoff>>
type History = Awaited<ReturnType<Remote['baselineHistory']>>
const events = shallowRef<History['events']>([])
const saved = shallowRef<History['latestSave']>()
const state = ref<'pending' | 'denied' | 'ready'>('pending')
watch(
  [
    open,
    layer,
    track,
    refresh,
    () => store.getStorageBinding(),
    () => (open.value ? cloudHandoff(store)?.revision() : undefined)
  ],
  async ([show, key], _, cleanup) => {
    changed.value = undefined
    unavailable.value = false
    comparing.value = false
    events.value = []
    saved.value = null
    if (!show || !key) return
    const request = new AbortController()
    cleanup(() => request.abort())
    state.value = 'pending'
    try {
      const client = cloudHandoff(store)
      if (!client) throw new Error('Cloud unavailable')
      const result = await client.baselineHistory(key, request.signal)
      if (request.signal.aborted) return
      events.value = result.events
      saved.value = result.latestSave
      state.value = 'ready'
      const node = store.graph.getNode(id)
      if (track.value && node && result.latestSave && result.events[0]?.revisionId) {
        comparing.value = true
        try {
          const names = await savedLayerChanges(
            client,
            node,
            result.latestSave.revisionId,
            request.signal
          )
          if (!request.signal.aborted) changed.value = creditLayers(names, result.edits)
        } catch {
          if (!request.signal.aborted) unavailable.value = true
        } finally {
          if (!request.signal.aborted) comparing.value = false
        }
      }
    } catch {
      if (!request.signal.aborted) state.value = 'denied'
    }
  }
)
</script>
<template>
  <details class="p-3" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>{{ ru ? 'История эталонов' : 'Baseline history' }}</summary>
    <div v-if="open" class="grid gap-2">
      <div v-if="saved">
        <strong>{{ ru ? 'Последнее сохранение документа' : 'Last document save' }}</strong>
        <div>
          {{ saved.author || (ru ? 'Автор неизвестен' : 'Unknown author') }} ·
          {{ saved.revisionId.slice(0, 8) }}
        </div>
        <time :datetime="saved.createdAt">{{
          new Date(saved.createdAt).toLocaleString(ru ? 'ru' : 'en')
        }}</time>
        <label v-if="events[0]?.revisionId" class="block">
          <input type="checkbox" v-model="track" />
          {{
            ru
              ? 'Сравнивать слой при сохранении. Загружаются оба файла.'
              : 'Compare this layer on save. Downloads both files.'
          }}
        </label>
        <p v-if="comparing">{{ ru ? 'Сравнение…' : 'Comparing…' }}</p>
        <p v-if="unavailable">
          {{
            ru
              ? 'Сравнение недоступно. Проверьте версию и доступ.'
              : 'Comparison unavailable. Check revision and access.'
          }}
        </p>
        <template v-if="changed">
          <p v-if="changed.length" role="status">
            {{ ru ? 'Изменения относительно эталона' : 'Changes since approval' }} ·
            {{ changed.length }}
          </p>
          <small v-else>{{
            ru ? 'Слой совпадает с эталоном' : 'Layer matches the baseline'
          }}</small>
          <div v-for="entry in changed.slice(0, 20)" :key="entry.layerId" class="break-words">
            {{ entry.name }}
            <small v-if="entry.edit" class="block"
              >{{ ru ? 'Последняя отметка редактора' : 'Last reported edit' }} ·
              {{ entry.edit.author }} ·
              <time :datetime="entry.edit.createdAt">{{
                new Date(entry.edit.createdAt).toLocaleString(ru ? 'ru' : 'en')
              }}</time></small
            >
          </div>
          <small>{{
            ru
              ? 'Указан автор сохранения файла. Слой могли менять несколько человек.'
              : 'The saver is shown above. Several people may have edited this layer.'
          }}</small>
        </template>
      </div>
      <small>{{
        ru ? 'Последние 20 действий с эталоном слоя' : 'Last 20 baseline actions for this layer'
      }}</small>
      <p v-if="state === 'pending'" role="status">{{ ru ? 'Загрузка…' : 'Loading…' }}</p>
      <p v-else-if="state === 'denied'" role="alert">
        {{
          ru
            ? 'История недоступна. Проверьте подключение и права управления доступом.'
            : 'History unavailable. Check your connection and sharing permissions.'
        }}
      </p>
      <p v-else-if="!events.length">{{ ru ? 'Записей нет' : 'No recorded actions' }}</p>
      <ol v-else>
        <li v-for="entry of events" :key="entry.id" class="border-b border-border py-2 break-words">
          <strong v-if="entry.revisionId"
            >{{ ru ? 'Установлен' : 'Set' }} · {{ entry.revisionId.slice(0, 8) }}</strong
          >
          <strong v-else>{{ ru ? 'Снят' : 'Cleared' }}</strong>
          <div>{{ entry.author || (ru ? 'Автор неизвестен' : 'Unknown author') }}</div>
          <time :datetime="entry.createdAt">{{
            new Date(entry.createdAt).toLocaleString(ru ? 'ru' : 'en')
          }}</time>
        </li>
      </ol>
      <button :disabled="state === 'pending'" @click="refresh++">
        {{ ru ? 'Обновить' : 'Refresh' }}
      </button>
    </div>
  </details>
</template>
