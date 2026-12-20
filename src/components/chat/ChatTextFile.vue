<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { prepareMaterials } from '@/app/editor/handoff/model-material'
import IconButton from '@/components/ui/button/IconButton.vue'
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const { disabled, profile } = defineProps<{ disabled: boolean; profile: string }>()
const emit = defineEmits<{ insert: [text: string] }>()
const picker = useTemplateRef('picker')
const preview = ref('')
const loading = ref(false)
const invalid = ref(false)
const review = useTemplateRef('review')
async function choose() {
  const file = picker.value?.files?.[0]
  if (!file || !picker.value || disabled || loading.value) return
  picker.value.value = ''
  preview.value = ''
  loading.value = true
  invalid.value = false
  try {
    if (!/\.(csv|txt)$/i.test(file.name)) throw new Error('Unsupported')
    const { text } = await prepareMaterials([file])
    if (!text || /openpencil:|\]\(|\[\[|@\[|<\|/i.test(text)) throw new Error('Unsupported')
    preview.value = text
  } catch {
    invalid.value = true
  } finally {
    loading.value = false
    review.value?.showModal()
  }
}
function add() {
  if (!preview.value || disabled) return
  const content = JSON.stringify({ data: preview.value })
  review.value?.close()
  emit('insert', '\n' + content + '\n')
}
</script>
<template>
  <input
    ref="picker"
    type="file"
    hidden
    accept=".csv,.txt"
    data-test-id="chat-text-file"
    @change="choose"
  />
  <IconButton
    :label="ru ? 'Добавить CSV или TXT' : 'Add CSV or TXT'"
    size="sm"
    :disabled="disabled || loading"
    @click="picker?.click()"
    ><icon-lucide-file-text class="size-4"
  /></IconButton>
  <dialog
    ref="review"
    class="m-auto max-w-[min(90vw,32rem)] rounded-lg border border-border bg-panel p-4 shadow-lg backdrop:bg-black/40"
    aria-labelledby="material-heading"
    @close="preview = ''"
  >
    <strong id="material-heading">{{ ru ? 'Данные из файла' : 'File data' }}</strong>
    <p v-if="invalid" role="alert">
      {{
        ru
          ? 'Выберите непустой CSV или TXT до 16 КиБ в UTF-8 без ссылок и управляющих символов.'
          : 'Choose a non-empty UTF-8 CSV or TXT up to 16 KiB without links or control characters.'
      }}
    </p>
    <template v-else>
      <p>
        {{
          ru
            ? 'Проверьте данные перед вставкой. При отправке текст попадёт в историю и к выбранной модели.'
            : 'Check for sensitive data before inserting. Sending shares this text with the selected model and saves it in chat history.'
        }}
        {{ profile }}
      </p>
      <pre class="my-3 max-h-[50vh] overflow-auto whitespace-pre-wrap break-all text-xs">{{
        preview
      }}</pre>
      <button type="button" class="rounded bg-accent px-3 py-2" :disabled="disabled" @click="add">
        {{ ru ? 'Вставить в черновик' : 'Insert into draft' }}
      </button>
    </template>
    <button type="button" class="ms-3 p-2" @click="review?.close()">
      {{ ru ? 'Отмена' : 'Cancel' }}
    </button>
  </dialog>
</template>
