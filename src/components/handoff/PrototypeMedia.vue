<script setup lang="ts">
import { ref, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { canPlayVideo } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { mediaClip, mediaEntry } from '@/app/editor/handoff/media'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import BranchEditor from './BranchEditor.vue'
import PrototypeFile from './PrototypeFile.vue'
const {
  id: inputId,
  ru,
  frames
} = defineProps<{ id: string; ru: boolean; frames: { id: string; name: string }[] }>()
const store = useEditorStore()
const clip = useSceneComputed(() => {
  const n = store.graph.getNode(inputId)
  return n && mediaClip(n)
})
const cue = ref(clip.value?.cue ?? 0),
  target = ref(clip.value?.target ?? ''),
  failed = ref(false)
const subtitles = ref(clip.value?.captions ?? ''),
  repeat = ref(clip.value?.loop ?? false)
watch(
  () => [inputId, clip.value],
  () => {
    cue.value = clip.value?.cue ?? 0
    target.value = clip.value?.target ?? ''
    subtitles.value = clip.value?.captions ?? ''
    repeat.value = clip.value?.loop ?? false
  }
)
function update(data?: string) {
  const n = store.graph.getNode(inputId)
  if (
    !n ||
    n.locked ||
    !resolveEditorProfile(store.state).edits ||
    !store.state.selectedIds.has(n.id)
  )
    return
  const value = data
    ? JSON.stringify({
        data,
        captions: subtitles.value,
        loop: repeat.value && !target.value,
        cue: cue.value,
        target: target.value
      })
    : undefined
  try {
    store.updateNodeWithUndo(n.id, { pluginData: mediaEntry(n, value) }, 'Prototype media')
    failed.value = false
  } catch {
    failed.value = true
  }
}
function load(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  const graph = store.graph,
    source = inputId
  if (!file.size || file.size > 1024 * 1024 || !canPlayVideo(file.type)) {
    failed.value = true
    return
  }
  const reader = new FileReader()
  reader.onerror = () => {
    failed.value = true
  }
  reader.onload = () => {
    if (source === inputId && graph === store.graph && input.isConnected)
      update(String(reader.result))
  }
  reader.readAsDataURL(file)
}
</script>
<template>
  <details data-test-id="prototype-media">
    <summary>{{ ru ? 'Видео или звук' : 'Video or audio' }}</summary>
    <div class="grid gap-2 py-2">
      <small>{{
        ru
          ? 'До 1 МиБ в файле. Только для плеера редактора.'
          : 'Up to 1 MiB embedded in the file. Editor playback only.'
      }}</small>
      <PrototypeFile :ru="ru"
        ><input
          type="file"
          class="min-w-0"
          accept="video/mp4,video/webm,audio/mpeg,audio/wav,audio/ogg"
          @change="load"
      /></PrototypeFile>
      <select
        v-model="target"
        :aria-label="ru ? 'Переход' : 'Destination'"
        class="w-full bg-transparent"
      >
        <option value="">{{ ru ? 'Без перехода' : 'No navigation' }}</option>
        <option
          v-for="frame in frames.filter((f) => f.id !== id)"
          :key="frame.id"
          :value="frame.id"
        >
          {{ frame.name }}
        </option>
      </select>
      <label
        >{{ ru ? 'Метка в секундах, 0 — в конце' : 'Cue in seconds, 0 at end'
        }}<AppNumberInput v-model="cue" min="0" step="0.1" class="w-full bg-transparent"
      /></label>
      <label
        >{{
          ru
            ? 'Субтитры · начало и конец в секундах, затем текст'
            : 'Captions · start and end in seconds, then text'
        }}<textarea
          v-model="subtitles"
          maxlength="16384"
          rows="3"
          class="w-full"
          :placeholder="ru ? '0 2 Приветствие\n2 4 Следующий шаг' : '0 2 Welcome\n2 4 Next step'"
        />
      </label>
      <label
        ><input v-model="repeat" type="checkbox" :disabled="!!target" />{{
          ru ? 'Повтор без перехода' : 'Loop without navigation'
        }}</label
      >
      <template v-if="clip">
        <BranchEditor v-if="clip.data.startsWith('data:video/')" :id="inputId" :ru="ru" video />
        <button @click="update(clip.data)">{{ ru ? 'Сохранить переход' : 'Save cue' }}</button>
        <button @click="update()">{{ ru ? 'Убрать медиа' : 'Remove media' }}</button>
      </template>
      <p v-if="failed" role="alert">
        {{
          ru ? 'Проверьте формат, размер файла и время.' : 'Check file format, size and cue time.'
        }}
      </p>
    </div>
  </details>
</template>
