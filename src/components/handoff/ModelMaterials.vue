<script setup lang="ts">
import { onBeforeUnmount } from 'vue'

import { prepareMaterials, type Selection } from '@/app/editor/handoff/model-material'

import PrototypeFile from './PrototypeFile.vue'
defineProps<{ ru: boolean; disabled: boolean }>()
const files = defineModel<Selection>({ required: true })
let generation = 0
onBeforeUnmount(() => {
  generation++
})
function clear() {
  generation++
  files.value = {}
}
async function select(event: Event) {
  const input = event.target as HTMLInputElement
  const batch = Array.from(input.files ?? [])
  input.value = ''
  if (!batch.length) return
  files.value = 'reading'
  const token = ++generation
  try {
    const ready = await prepareMaterials(batch)
    if (token === generation) files.value = ready
  } catch {
    if (token === generation) files.value = 'invalid'
  }
}
</script>
<template>
  <div class="grid gap-1">
    <label
      >{{ ru ? 'Вложения для локальной модели' : 'Files for local model' }}
      <PrototypeFile :ru="ru" multiple
        ><input
          class="w-full"
          type="file"
          accept=".csv,.txt,.jpg,.jpeg,.png"
          multiple
          :disabled="disabled"
          @change="select"
      /></PrototypeFile>
    </label>
    <small>{{
      ru
        ? 'Один CSV или TXT в UTF-8 до 16 КиБ и один PNG или JPEG до 4 Мп. Вместе до 2 МиБ. После подтверждения отправятся только показанные текст и изображение.'
        : 'One UTF-8 CSV or TXT up to 16 KiB and one PNG or JPEG up to 4 MP. Total up to 2 MiB. Only the previewed text and image are attached on confirmation.'
    }}</small>
    <p v-if="files === 'reading'">{{ ru ? 'Подготовка…' : 'Preparing…' }}</p>
    <p v-else-if="files === 'invalid'" role="alert">
      {{
        ru
          ? 'Проверьте формат, размер и отсутствие ссылок. Вложения не отправлены.'
          : 'Check type, size and links. No files sent.'
      }}
    </p>
    <template v-else>
      <pre v-if="files.text" class="max-h-40 overflow-auto whitespace-pre-wrap break-all">{{
        files.text
      }}</pre>
      <img
        v-if="files.image"
        class="max-w-full"
        :alt="ru ? 'Изображение для модели' : 'Image for model'"
        :src="files.image.preview"
      />
    </template>
    <button
      v-if="typeof files === 'string' || files.image || files.text"
      type="button"
      :disabled="disabled"
      @click="clear"
    >
      {{ ru ? 'Убрать вложения' : 'Remove attachments' }}
    </button>
  </div>
</template>
