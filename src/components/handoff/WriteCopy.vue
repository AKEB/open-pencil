<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue'

import { useEditorStore } from '@/app/editor/active-store'
import { alternatives, placeText, writingPrompt } from '@/app/editor/handoff/copywriting'
import { planAnswer } from '@/app/editor/handoff/plan-prompt'
import { focusNodes } from '@/app/editor/selection/focus'

defineProps<{ ru: boolean }>()
const editor = useEditorStore()
const brief = ref(''),
  labels = ref<string[]>([]),
  chosen = ref(''),
  failed = ref(false),
  busy = ref(false)
let page = ''
let controller: AbortController | undefined
function clear() {
  controller?.abort()
  labels.value = []
  chosen.value = ''
  failed.value = false
}
watch([brief, () => editor.state.currentPageId], clear, { flush: 'sync' })
onBeforeUnmount(clear)
async function generate() {
  if (busy.value) return
  clear()
  busy.value = true
  page = editor.state.currentPageId
  const job = new AbortController()
  controller = job
  try {
    const text = writingPrompt(brief.value)
    const { createAIModelRuntime } = await import('@/app/ai/models/runtime')
    const { askModel } = await import('@/app/ai/models/ask')
    const runtime = await createAIModelRuntime('design')
    if (runtime?.kind !== 'direct') throw new Error('Expected a local model')
    job.signal.throwIfAborted()
    const result = await askModel(runtime, { text, signal: job.signal, maxOutputTokens: 1500 })
    job.signal.throwIfAborted()
    labels.value = alternatives(planAnswer(result))
  } catch {
    failed.value = !job.signal.aborted
  } finally {
    busy.value = false
  }
}
function accept() {
  try {
    const id = placeText(editor, page, chosen.value)
    clear()
    focusNodes(editor, [id])
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <details class="grid gap-1">
    <summary>{{ ru ? 'Написать новый текст' : 'Write new copy' }}</summary>
    <label
      >{{
        ru
          ? 'Локальная модель получит только эту задачу'
          : 'Send only this brief to the local model'
      }}
      <textarea v-model="brief" class="w-full bg-transparent" maxlength="500" />
    </label>
    <button v-if="busy" type="button" @click="clear">{{ ru ? 'Отменить' : 'Cancel' }}</button>
    <button v-else type="button" :disabled="!brief.trim()" @click="generate">
      {{ ru ? 'Предложить три варианта' : 'Suggest three alternatives' }}
    </button>
    <button
      v-for="label in labels"
      :key="label"
      type="button"
      class="block w-full text-start break-words"
      @click="chosen = label"
    >
      {{ label }}
    </button>
    <template v-if="labels.length">
      <label
        >{{ ru ? 'Выберите вариант и проверьте факты' : 'Choose one and verify the facts'
        }}<textarea v-model="chosen" class="w-full bg-transparent" maxlength="500" />
      </label>
      <button type="button" :disabled="!chosen.trim()" @click="accept">
        {{ ru ? 'Вставить справа новым слоем' : 'Insert as a new layer on the right' }}
      </button>
      <button type="button" @click="clear">{{ ru ? 'Отбросить' : 'Discard' }}</button>
    </template>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Проверьте модель, права и текст без ссылок.'
          : 'Check model, edit access and plain text without links.'
      }}
    </p>
  </details>
</template>
