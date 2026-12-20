<script setup lang="ts">
import { computed, ref } from 'vue'

import { readBrief } from '@/app/editor/handoff/brief'

import LinkedTicket from './LinkedTicket.vue'

defineProps<{ ru: boolean }>()
const text = defineModel<string>('text', { required: true })
const issue = defineModel<string>('issue', { required: true })
const preview = ref<ReturnType<typeof readBrief>>()
const error = ref(false)
let request = 0
async function openFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const job = ++request
  preview.value = undefined
  error.value = false
  if (!file) return
  try {
    if (file.size > 131072) throw new Error('File too large')
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (job === request) preview.value = readBrief(file.name, raw)
  } catch {
    if (job === request) error.value = true
  }
}
function apply() {
  if (!preview.value) return
  text.value = preview.value.text
  issue.value = preview.value.issue
  preview.value = undefined
}
const blocks = computed(() => text.value.split('\n'))
const marker = /^(# |- \[[ xX]\] |- )/
const task = /^- \[[ xX]\] /
function change(i: number, value: string) {
  const next = blocks.value.slice()
  next[i] = value
  text.value = next.join('\n')
}
function move(i: number, delta: number) {
  const next = blocks.value.slice()
  const [line] = next.splice(i, 1)
  next.splice(i + delta, 0, line)
  text.value = next.join('\n')
}
function format(i: number, event: Event) {
  const type = (event.target as HTMLSelectElement).value
  change(i, type + blocks.value[i].replace(marker, ''))
}
function remove(i: number) {
  text.value = blocks.value.filter((_, index) => i !== index).join('\n')
}
</script>
<template>
  <LinkedTicket v-model:text="text" v-model:issue="issue" :ru="ru" />
  <label
    >{{ ru ? 'Импорт требований' : 'Import requirements' }}
    <input type="file" class="block w-full min-w-0" accept=".json,.md,.txt" @change="openFile"
  /></label>
  <small>Jira / GitLab JSON · MD / TXT · 128 KiB</small>
  <p v-if="error" role="alert">
    {{
      ru
        ? 'Проверьте формат, до 4000 символов и 100 строк.'
        : 'Check format, up to 4000 characters and 100 lines.'
    }}
  </p>
  <div v-if="preview">
    <strong>{{ preview.issue }}</strong>
    <p class="max-h-44 overflow-auto whitespace-pre-wrap break-words">{{ preview.text }}</p>
    <small>{{
      ru ? 'Заменит текущий черновик и номер задачи.' : 'Replaces current draft and issue.'
    }}</small>
    <button @click="apply">{{ ru ? 'В черновик' : 'Use as draft' }}</button>
    <button @click="preview = undefined">{{ ru ? 'Отмена' : 'Cancel' }}</button>
  </div>
  <details v-if="blocks.length <= 100">
    <summary>{{ ru ? 'Правка блоков' : 'Edit blocks' }}</summary>
    <div v-for="(line, i) in blocks" :key="i" class="my-2 grid gap-1">
      <div class="flex gap-1">
        <select
          :aria-label="(ru ? 'Тип ' : 'Type ') + (i + 1)"
          :value="line.match(marker)?.[0]?.replace(/\[[xX]\]/, '[ ]') ?? ''"
          @change="format(i, $event)"
        >
          <option value="">{{ ru ? 'Текст' : 'Text' }}</option>
          <option value="# ">{{ ru ? 'Заголовок' : 'Heading' }}</option>
          <option value="- ">{{ ru ? 'Пункт' : 'Bullet' }}</option>
          <option value="- [ ] ">{{ ru ? 'Задача' : 'Task' }}</option>
        </select>
        <button
          :disabled="!i"
          :aria-label="(ru ? 'Вверх ' : 'Move up ') + (i + 1)"
          @click="move(i, -1)"
        >
          ↑
        </button>
        <button
          :disabled="i === blocks.length - 1"
          :aria-label="(ru ? 'Вниз ' : 'Move down ') + (i + 1)"
          @click="move(i, 1)"
        >
          ↓
        </button>
        <button :aria-label="(ru ? 'Удалить ' : 'Remove ') + (i + 1)" @click="remove(i)">×</button>
      </div>
      <div class="flex">
        <input
          v-if="task.test(line)"
          type="checkbox"
          :aria-label="(ru ? 'Готово ' : 'Done ') + (i + 1)"
          :checked="/^- \[x\]/i.test(line)"
          @change="
            change(
              i,
              (($event.target as HTMLInputElement).checked ? '- [x] ' : '- [ ] ') + line.slice(6)
            )
          "
        />
        <input
          class="min-w-0 flex-1"
          :aria-label="(ru ? 'Блок ' : 'Block ') + (i + 1)"
          :value="line.replace(marker, '')"
          maxlength="4000"
          @input="
            change(i, (line.match(marker)?.[0] ?? '') + ($event.target as HTMLInputElement).value)
          "
        />
      </div>
    </div>
    <button :disabled="blocks.length >= 100" @click="text += '\n'">
      {{ ru ? 'Добавить блок' : 'Add block' }}
    </button>
  </details>
  <small v-if="text.length > 4000 || blocks.length > 100" role="alert">{{
    ru ? 'Максимум 4000 символов и 100 строк' : 'Maximum 4000 characters and 100 lines'
  }}</small>
</template>
