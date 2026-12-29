<script setup lang="ts">
import { ref, onBeforeUnmount, shallowRef } from 'vue'

import { downloadBlob } from '@/app/document/io/browser'

import PrototypeFile from './PrototypeFile.vue'

defineProps<{ ru: boolean }>()
const busy = ref(false),
  failed = ref(false)
const copy = shallowRef<{
  bytes: Uint8Array
  total: number
  skipped: number
  external: number
} | null>(null)
let active = true
onBeforeUnmount(() => {
  active = false
})
async function load(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || busy.value) return
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  copy.value = null
  failed.value = false
  busy.value = true
  try {
    const { slideLimit } = await import('@/app/editor/handoff/slide-package')
    if (!/\.pptx$/i.test(file.name) || file.size > slideLimit)
      throw new Error('Invalid presentation')
    const { returnSlides } = await import('@/app/editor/handoff/return-slides')
    const { graph, total, skipped, external } = returnSlides(
      new Uint8Array(await file.arrayBuffer())
    )
    const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
    const bytes = await exportFigFile(graph)
    if (active) copy.value = { bytes, total, skipped, external: external.length }
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
function save() {
  if (!copy.value || !active) return
  downloadBlob(copy.value.bytes, 'slides-copy.fig', 'application/octet-stream')
  copy.value = null
}
</script>
<template>
  <details class="grid gap-1 text-xs">
    <summary>{{ ru ? 'Импорт PPTX в отдельный файл' : 'Import PPTX as a separate file' }}</summary>
    <p>
      {{
        ru
          ? 'До 16 МБ и 100 слайдов. Переносятся порядок, текст, фигуры, группы, встроенные PNG/JPEG и заметки. Без анимации и внешних изображений. Оформление может измениться.'
          : 'Up to 16 MB and 100 slides. Keeps order, text, shapes, groups, embedded PNG/JPEG and notes. Skips animation and external images. Formatting may change.'
      }}
    </p>
    <PrototypeFile :ru="ru"
      ><input
        class="w-full"
        type="file"
        :disabled="busy"
        accept=".pptx"
        aria-label="PPTX"
        @change="load"
    /></PrototypeFile>
    <small v-if="busy" role="status">{{ ru ? 'Чтение…' : 'Reading…' }}</small>
    <small v-if="failed" role="alert">{{
      ru ? 'Проверьте состав и размер PPTX' : 'Check PPTX contents and size'
    }}</small>
    <template v-if="copy">
      <p>
        {{ ru ? 'Слайдов' : 'Slides' }} {{ copy.total }} ·
        {{ ru ? 'Пропущено объектов' : 'Skipped objects' }} {{ copy.skipped }} ·
        {{ ru ? 'Внешние ссылки (не загружены)' : 'External links (not fetched)' }}
        {{ copy.external }}
      </p>
      <button @click="save">
        {{ ru ? 'Скачать копию .fig с заметками' : 'Download .fig copy with notes' }}
      </button>
      <button @click="copy = null">{{ ru ? 'Отменить' : 'Cancel' }}</button>
    </template>
  </details>
</template>
