<script setup lang="ts">
import { ref, onScopeDispose, computed } from 'vue'

import { linkedTicket, updatedDraft } from '@/app/editor/handoff/ticket-link'

defineProps<{ ru: boolean }>()
const text = defineModel<string>('text', { required: true })
const issue = defineModel<string>('issue', { required: true })
const url = ref(''),
  key = ref(''),
  failed = ref(false),
  busy = ref(false),
  connected = ref(false)
let link: ReturnType<typeof linkedTicket> | undefined
const preview = ref<{ text: string; issue: string }>(),
  previous = ref<string>()
function disconnect() {
  link?.close()
  link = undefined
  key.value = ''
  previous.value = undefined
  preview.value = undefined
  connected.value = false
  busy.value = false
}
onScopeDispose(disconnect)
const merged = computed(() => {
  if (!preview.value) return undefined
  try {
    const result = updatedDraft(text.value, previous.value, preview.value.text)
    if (result.length <= 4000 && result.split('\n').length <= 100) return result
  } catch {
    return undefined
  }
  return undefined
})
async function refresh() {
  if (busy.value) return
  failed.value = false
  preview.value = undefined
  try {
    link ??= linkedTicket(url.value, key.value)
    key.value = ''
    connected.value = true
  } catch {
    key.value = ''
    failed.value = true
    return
  }
  const active = link
  busy.value = true
  try {
    const current = await active.read()
    if (active === link) preview.value = current
  } catch {
    if (active === link) {
      failed.value = true
      disconnect()
    }
  } finally {
    if (active === link) busy.value = false
  }
}
async function apply() {
  const draft = text.value,
    refId = issue.value,
    next = merged.value,
    active = link,
    source = preview.value
  if (busy.value || !active || !source || !next) return
  busy.value = true
  try {
    await active.verify(source)
    if (active !== link) return
    if (draft !== text.value || refId !== issue.value) throw new Error('Draft changed')
    text.value = next
    if (source.issue) issue.value = source.issue
    previous.value = source.text
    preview.value = undefined
  } catch {
    if (active === link) {
      failed.value = true
      disconnect()
    }
  } finally {
    if (active === link) busy.value = false
  }
}
</script>
<template>
  <details class="grid gap-1">
    <summary>{{ ru ? 'Связать задачу Jira или GitLab' : 'Link Jira or GitLab issue' }}</summary>
    <small>{{
      ru
        ? 'Только чтение. Ключ отправляется на введённый адрес. Нужен HTTPS и доступ CORS.'
        : 'Read only. The key goes to the entered HTTPS host. Requires CORS.'
    }}</small>
    <label
      >API URL<input
        v-model.trim="url"
        class="w-full"
        :disabled="connected"
        placeholder="https://…/rest/api/3/issue/WEB-91"
    /></label>
    <small>/api/v4/projects/22/issues/14</small>
    <label v-if="!connected"
      >Bearer<input v-model.trim="key" class="w-full" type="password" autocomplete="off"
    /></label>
    <button type="button" :disabled="busy || !url || (!connected && !key)" @click="refresh">
      {{ ru ? 'Сравнить с задачей' : 'Compare with issue' }}
    </button>
    <button v-if="connected" type="button" @click="disconnect">
      {{ ru ? 'Отключить задачу' : 'Disconnect issue' }}
    </button>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Данные изменились или недоступны. Черновик сохранён.'
          : 'Source changed or unavailable. Draft kept.'
      }}
    </p>
    <template v-if="preview">
      <del v-if="previous" class="whitespace-pre-wrap">{{ previous }}</del>
      <ins class="whitespace-pre-wrap">{{ preview.text }}</ins>
      <p v-if="!merged">
        {{
          ru
            ? 'Конфликт с локальной правкой или превышен лимит. Сравните вручную.'
            : 'Local edit conflict or limit exceeded. Compare manually.'
        }}
      </p>
      <button v-else type="button" :disabled="busy" @click="apply">
        {{ ru ? 'Обновить черновик' : 'Update draft' }}
      </button>
    </template>
  </details>
</template>
