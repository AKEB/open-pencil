<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { usageStorage } from '@/app/cache'
import { changeLocalWidget, localWidgets, widgetForTask } from '@/app/editor/handoff/custom-widget'
import { parseWidget, widgetFields } from '@/app/editor/handoff/inspector-widget'

const { ru, manifest } = defineProps<{ ru: boolean; manifest: string }>()
const emit = defineEmits<{ apply: [value: string]; remove: [value: string] }>()
const key = 'mglabs.inspect.custom.v1'
const request = ref(''),
  name = ref(''),
  draft = ref(''),
  accept = ref(false),
  error = ref(false)
const items = ref<ReturnType<typeof localWidgets>>([])
try {
  items.value = localWidgets(usageStorage.getItem(key))
} catch {
  error.value = true
}
const fields = computed(() => {
  try {
    return widgetFields(draft.value)
  } catch {
    return ''
  }
})
watch(
  [name, draft],
  () => {
    accept.value = false
  },
  { flush: 'sync' }
)
function prepare(source?: string) {
  draft.value = ''
  error.value = false
  try {
    draft.value = source ? parseWidget(source) : widgetForTask(request.value)
  } catch {
    error.value = true
  }
}
function change(id?: string) {
  if (!id && (!accept.value || !fields.value)) return
  try {
    const source = usageStorage.getItem(key)
    const value = changeLocalWidget(source, id ?? { name: name.value, manifest: draft.value })
    const previous = items.value.find((item) => item.id === id)
    usageStorage.setItem(key, value)
    if (usageStorage.getItem(key) !== value) throw new Error('Storage unavailable')
    items.value = localWidgets(value)
    if (previous) emit('remove', previous.manifest)
    else emit('apply', draft.value)
    name.value = ''
    draft.value = ''
    request.value = ''
    error.value = false
  } catch {
    error.value = true
  }
}
</script>
<template>
  <details data-test-id="custom-inspector">
    <summary>{{ ru ? 'Собственный инспектор' : 'Custom inspector' }}</summary>
    <div class="grid gap-2">
      <label
        >{{ ru ? 'Что проверять?' : 'What to inspect?'
        }}<input
          v-model="request"
          maxlength="240"
          class="w-full rounded border"
          :placeholder="ru ? 'Размеры и шрифты' : 'Dimensions and typography'"
          @input="draft = ''"
      /></label>
      <button :disabled="!request.trim()" @click="prepare()">
        {{ ru ? 'Собрать без сети' : 'Build offline' }}
      </button>
      <button :disabled="!manifest" @click="prepare(manifest)">
        {{ ru ? 'Взять текущий JSON' : 'Use current JSON' }}
      </button>
      <template v-if="fields">
        <pre class="whitespace-pre-wrap break-all">{{ draft }}</pre>
        <label
          >{{ ru ? 'Название инспектора' : 'Inspector name'
          }}<input maxlength="60" class="w-full rounded border" v-model="name"
        /></label>
        <button
          type="button"
          :aria-pressed="accept"
          class="rounded border p-2 text-start"
          @click="accept = !accept"
        >
          {{ accept ? '✓ ' : ''
          }}{{ ru ? 'Разрешить только чтение выделения' : 'Allow reading selection only' }} ·
          {{ fields }}
        </button>
        <button :disabled="!accept || !name.trim()" @click="change()">
          {{ ru ? 'Установить в этом профиле' : 'Install in this profile' }}
        </button>
      </template>
      <p v-if="error" role="alert">
        {{
          ru
            ? 'Проверьте запрос, уникальное имя и лимит в 12 инспекторов.'
            : 'Check the task, unique name and limit of 12 inspectors.'
        }}
      </p>
      <div v-for="item in items" :key="item.id" class="grid gap-1">
        <small>{{ widgetFields(item.manifest) }}</small>
        <button @click="emit('apply', item.manifest)">
          {{ ru ? 'Запустить' : 'Run' }} {{ item.name }}
        </button>
        <button @click="change(item.id)">{{ ru ? 'Удалить' : 'Remove' }} {{ item.name }}</button>
      </div>
    </div>
  </details>
</template>
