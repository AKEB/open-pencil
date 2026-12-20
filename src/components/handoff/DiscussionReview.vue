<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'

import type { CommentThread } from '@open-pencil/scene-graph'

import { localOnly } from '@/app/ai/models/local-policy'
import { openDiscussion, discussionPrompt, decisionQuotes } from '@/app/editor/handoff/discussion'
const { layer, threads, ru } = defineProps<{
  ru: boolean
  layer: string
  threads: readonly CommentThread[]
}>()
defineEmits<{ focus: [id: string] }>()
const entries = computed(() => openDiscussion(layer, threads))
const snapshot = computed(() => JSON.stringify([layer, entries.value]))
const ready = computed(() => {
  try {
    return !!discussionPrompt(entries.value)
  } catch {
    return false
  }
})
const results = ref<ReturnType<typeof decisionQuotes> | null>(null),
  busy = ref(false),
  failed = ref(false)
let current: AbortController | undefined
function reset() {
  current?.abort()
  current = undefined
  results.value = null
  failed.value = busy.value = false
}
watch(snapshot, reset, { flush: 'sync' })
onBeforeUnmount(reset)
async function review() {
  if (!localOnly || busy.value || !ready.value) return
  reset()
  const job = new AbortController()
  current = job
  busy.value = true
  const reviewed = snapshot.value
  try {
    const text = discussionPrompt(entries.value)
    const { createAIModelRuntime } = await import('@/app/ai/models/runtime')
    const { askModel } = await import('@/app/ai/models/ask')
    const runtime = await createAIModelRuntime('design')
    if (runtime?.kind !== 'direct') throw new Error('Local model required')
    job.signal.throwIfAborted()
    const answer = await askModel(runtime, { text, signal: job.signal, maxOutputTokens: 512 })
    job.signal.throwIfAborted()
    if (snapshot.value === reviewed) results.value = decisionQuotes(entries.value, answer)
  } catch {
    if (!job.signal.aborted) failed.value = true
  } finally {
    if (current === job) busy.value = false
  }
}
</script>
<template>
  <details v-if="localOnly && entries.length" class="grid gap-2">
    <summary>{{ ru ? 'Решения в открытых обсуждениях' : 'Decisions in open discussions' }}</summary>
    <div class="max-h-48 overflow-auto">
      <ol v-for="entry in entries" :key="entry.id" class="my-2 list-inside list-decimal">
        <li
          v-for="message in entry.messages"
          :key="message.id"
          class="whitespace-pre-wrap break-words"
        >
          {{ message.text }}
        </li>
      </ol>
    </div>
    <button v-if="busy" @click="reset">{{ ru ? 'Отменить' : 'Cancel' }}</button>
    <button v-else-if="ready" @click="review">
      {{ ru ? 'Передать этот текст локальной модели' : 'Send this text to the local model' }}
    </button>
    <p v-else>{{ ru ? 'Слишком много текста' : 'Too much text' }}</p>
    <p v-if="failed" role="alert">
      {{ ru ? 'Не удалось проверить источники' : 'Could not verify sources' }}
    </p>
    <div v-if="results" aria-live="polite">
      <p v-if="!results.length">{{ ru ? 'Решения не найдены' : 'No decisions found' }}</p>
      <p v-else>
        {{ ru ? 'Сверьте цитаты с обсуждением' : 'Check these quotes against the discussion' }}
      </p>
      <button
        v-for="result in results"
        :key="result.thread"
        class="my-1 block text-start break-words underline"
        @click="$emit('focus', result.thread)"
      >
        {{ result.message.text }}
      </button>
    </div>
  </details>
</template>
