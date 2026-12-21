<script setup lang="ts">
import { useClipboard } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { cellOffers, chooseCell } from '@/app/collab/cell-recovery'
import { useEditorStore } from '@/app/editor/active-store'
import { pigment } from '@/app/editor/handoff/palette'

import TableImport from './TableImport.vue'
import ToolbarMenu from './ToolbarMenu.vue'

const store = useEditorStore()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const changes = computed(() => cellOffers(store))
const open = ref(false)
const newColor = ref('#aabbee')
const language = ref('JS')
const source = ref('')
const { copy, copied } = useClipboard({ legacy: true })
const original = ref<{ id: string; text: string; language: string }>()
const conflict = ref(false)
watch(open, (visible) => {
  conflict.value = false
  if (!visible) {
    if (original.value) source.value = ''
    original.value = undefined
    return
  }
  const [node] = selected()
  const meta = node?.pluginData.find((p) => p.pluginId === 'mglabs-board' && p.key === 'code')
  if (store.state.selectedIds.size === 1 && node?.type === 'TEXT' && meta) {
    original.value = { id: node.id, text: node.text, language: meta.value }
    source.value = node.text
    language.value = meta.value
  }
})
function saveCode() {
  const prior = original.value
  if (
    !prior ||
    !store.state.selectedIds.has(prior.id) ||
    !store.reviseBoardCode(prior.id, prior, source.value, language.value)
  ) {
    conflict.value = true
    return
  }
  open.value = false
}
const palette = computed(() => {
  void store.state.sceneVersion
  const root = store.graph.getNode(store.graph.rootId)
  const raw = root?.pluginData.find(
    (p) => p.pluginId === 'mglabs-board' && p.key === 'palette'
  )?.value
  return [...new Set(raw?.split(',', 12).filter((c) => /^#[\da-f]{6}$/.test(c)))]
})
function selected() {
  return [...store.state.selectedIds].flatMap((id) => {
    const node = store.graph.getNode(id)
    return node && !node.locked && node.visible ? [node] : []
  })
}
function apply(hex: string) {
  const color = pigment(hex)
  const targets = selected()
  store.undo.runBatch('Apply board colour', () => {
    const sticky = targets.filter((node) => node.type === 'STICKY')
    if (sticky.length)
      store.setStickyColor(
        sticky.map((node) => node.id),
        color
      )
    for (const node of targets)
      if (node.type !== 'STICKY')
        store.updateNodeWithUndo(node.id, {
          fills: [{ type: 'SOLID', color, opacity: 1, visible: true }]
        })
  })
  open.value = false
}
function place(stamp?: string) {
  const anchor = selected()[0]
  if (!anchor) return
  const inserted = store.addBoardItem(
    anchor.id,
    stamp
      ? { kind: 'stamp', text: stamp }
      : { kind: 'code', language: language.value, text: source.value }
  )
  if (inserted) {
    if (!stamp) source.value = ''
    open.value = false
  }
}
</script>
<template>
  <ToolbarMenu
    v-model:open="open"
    :label="ru ? 'Инструменты доски' : 'Board tools'"
    property="toolbar-board"
  >
    <template #trigger
      ><icon-lucide-stamp class="size-4" /><span v-if="changes.length" role="status">{{
        changes.length
      }}</span></template
    >
    <div
      class="grid max-h-[80vh] w-64 gap-2 overflow-auto p-2 text-xs"
      @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
    >
      <strong v-if="changes.length">{{
        ru ? 'Другой автор изменил ваши ячейки' : 'Your cells changed remotely'
      }}</strong>
      <div
        v-for="offer in changes"
        :key="offer.id"
        class="grid gap-1 break-words rounded border p-1"
      >
        <span>{{ offer.label }}</span>
        <span>{{ ru ? 'Сейчас' : 'Current' }} · {{ offer.current }}</span>
        <span>{{ ru ? 'Ваш вариант' : 'Yours' }} · {{ offer.local }}</span>
        <button type="button" @click="chooseCell(store, offer, false)">
          {{ ru ? 'Оставить текущее' : 'Keep current' }}
        </button>
        <button
          v-if="
            !store.graph.getNode(offer.id)?.styleRuns.length &&
            !store.graph.getNode(offer.id)?.textPathData
          "
          type="button"
          @click="chooseCell(store, offer, true)"
        >
          {{ ru ? 'Восстановить моё' : 'Restore mine' }}
        </button>
      </div>
      <TableImport :ru="ru" @done="open = false" />
      <strong>{{ ru ? 'Штампы' : 'Stamps' }}</strong>
      <div class="flex gap-1">
        <button
          v-for="mark in ['✓', '★', '?', '♥', '+1', '!']"
          :key="mark"
          class="flex-1 rounded border p-1 text-base"
          type="button"
          @click="place(mark)"
        >
          {{ mark }}
        </button>
      </div>
      <strong>{{ ru ? 'Палитра доски' : 'Board palette' }}</strong>
      <div class="flex flex-wrap gap-1">
        <div v-for="hex in palette" :key="hex" class="flex items-center">
          <button
            type="button"
            class="size-6 rounded border"
            :style="{ backgroundColor: hex }"
            :aria-label="(ru ? 'Применить ' : 'Apply ') + hex"
            @click="apply(hex)"
          />
          <button
            type="button"
            class="px-1"
            :aria-label="(ru ? 'Удалить ' : 'Remove ') + hex"
            @click="store.setBoardPalette(palette.filter((c) => c !== hex))"
          >
            ×
          </button>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <input v-model="newColor" type="color" :aria-label="ru ? 'Новый цвет' : 'New colour'" />
        <button
          type="button"
          class="rounded border p-1 disabled:opacity-50"
          :disabled="palette.length >= 12 || palette.includes(newColor)"
          @click="store.setBoardPalette([...palette, newColor])"
        >
          {{ ru ? 'Сохранить цвет' : 'Save colour' }}
        </button>
      </div>
      <label class="flex items-center justify-between"
        >{{ ru ? 'Язык' : 'Language'
        }}<select v-model="language">
          <option
            v-for="lang in [
              'JS',
              'TS',
              'HTML',
              'CSS',
              'Python',
              'Go',
              'Java',
              'SQL',
              'Rust',
              'JSON',
              'Shell',
              'Text'
            ]"
            :key="lang"
          >
            {{ lang }}
          </option>
        </select></label
      >
      <textarea
        v-model="source"
        :aria-label="ru ? 'Исходный код' : 'Source code'"
        class="w-full rounded border p-2 font-mono"
        :placeholder="ru ? 'Вставьте код' : 'Paste code'"
        spellcheck="false"
        rows="4"
        maxlength="8192"
      />
      <button
        type="button"
        class="rounded border p-1 disabled:opacity-50"
        :disabled="!source.trim()"
        @click="original ? saveCode() : place()"
      >
        {{ original ? (ru ? 'Обновить код' : 'Update code') : ru ? 'Вставить код' : 'Insert code' }}
      </button>
      <button type="button" :disabled="!source" @click="copy(source)">
        {{ copied ? (ru ? 'Скопировано' : 'Copied') : ru ? 'Скопировать код' : 'Copy code' }}
      </button>
      <span v-if="conflict" role="alert">{{
        ru
          ? 'Блок изменён. Скопируйте правки и откройте его заново.'
          : 'Sample changed. Copy your edits and reopen.'
      }}</span>
    </div>
  </ToolbarMenu>
</template>
