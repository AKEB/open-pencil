<script setup lang="ts">
import { useTimeoutFn } from '@vueuse/core'
import { uniq } from 'es-toolkit'
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { cellOffers, chooseCell } from '@/app/collab/cell-recovery'
import { useEditorStore } from '@/app/editor/active-store'
import { pigment } from '@/app/editor/handoff/palette'
import { writeTauriClipboardText } from '@/app/tauri/clipboard'
import { isTauri } from '@/app/tauri/env'

import TableImport from './TableImport.vue'
import ToolbarMenu from './ToolbarMenu.vue'

const store = useEditorStore()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const changes = computed(() => cellOffers(store))
const open = ref(false)
const newColor = ref('#aabbee')
const incoming = ref('')
const invalidColors = ref(false)
const language = ref('JS')
const source = ref('')
const copiedKind = ref<'code' | 'palette' | 'manual'>()
const copied = computed(() => copiedKind.value === 'code')
const coloursCopied = computed(() => copiedKind.value === 'palette')
const feedbackMs = 2200
const { start: clearCopied } = useTimeoutFn(
  () => {
    copiedKind.value = undefined
  },
  feedbackMs,
  { immediate: false }
)
const manualText = ref('')
async function copy(value: string, kind: 'code' | 'palette') {
  copiedKind.value = undefined
  manualText.value = ''
  try {
    if (isTauri()) await writeTauriClipboardText(value)
    else await navigator.clipboard.writeText(value)
    copiedKind.value = kind
    clearCopied()
  } catch {
    if (!open.value) return
    manualText.value = value
    copiedKind.value = 'manual'
  }
}
const original = ref<{ id: string; text: string; language: string }>()
const conflict = ref(false)
watch(open, (visible) => {
  conflict.value = false
  copiedKind.value = undefined
  manualText.value = ''
  incoming.value = ''
  invalidColors.value = false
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
const reviewPalette = ref<string>()
watch(
  incoming,
  () => {
    reviewPalette.value = palette.value.join(',')
  },
  { flush: 'sync' }
)
const paletteChanged = computed(
  () => !!incoming.value.trim() && reviewPalette.value !== palette.value.join(',')
)
function importPalette() {
  if (paletteChanged.value) return
  const merged = uniq([
    ...palette.value,
    ...incoming.value
      .trim()
      .toLowerCase()
      .split(/[,\s]+/)
  ])
  invalidColors.value = merged.length === palette.value.length || !store.setBoardPalette(merged)
  if (!invalidColors.value) incoming.value = ''
}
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
      <div class="flex gap-2">
        <button
          type="button"
          :disabled="!palette.length"
          @click="copy(palette.join(', '), 'palette')"
        >
          {{
            coloursCopied
              ? ru
                ? 'Цвета скопированы'
                : 'Colours copied'
              : ru
                ? 'Копировать цвета'
                : 'Copy colours'
          }}
        </button>
        <input
          v-model="incoming"
          class="min-w-0 flex-1 border"
          maxlength="256"
          :aria-label="ru ? 'Цвета другой доски' : 'Colours from another board'"
          placeholder="#aabbcc, #112233"
          @input="invalidColors = false"
        />
        <button type="button" :disabled="!incoming.trim() || paletteChanged" @click="importPalette">
          {{ ru ? 'Добавить цвета' : 'Add colours' }}
        </button>
      </div>
      <p>
        {{
          ru
            ? 'Добавляются только новые цвета. Изменения исходной доски не переносятся.'
            : 'Only new colours are added. Later changes on the source board are not synced.'
        }}
      </p>
      <div v-if="paletteChanged" role="alert">
        {{
          ru
            ? 'Палитра изменилась. Сверьте цвета перед добавлением.'
            : 'Palette changed. Check the colours before adding.'
        }}
        <button type="button" @click="reviewPalette = palette.join(',')">
          {{ ru ? 'Цвета проверены' : 'Reviewed colours' }}
        </button>
      </div>
      <span v-if="invalidColors" role="alert">
        {{
          ru
            ? 'Укажите новые цвета #RRGGBB. Максимум 12 цветов на доске.'
            : 'Enter new #RRGGBB colours. Maximum 12 colours per board.'
        }}
      </span>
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
      <button type="button" :disabled="!source" @click="copy(source, 'code')">
        {{ copied ? (ru ? 'Скопировано' : 'Copied') : ru ? 'Скопировать код' : 'Copy code' }}
      </button>
      <label v-if="manualText" role="alert">
        {{
          ru
            ? 'Буфер обмена недоступен. Скопируйте вручную.'
            : 'Clipboard unavailable. Copy manually.'
        }}
        <textarea
          readonly
          :value="manualText"
          @focus="($event.target as HTMLTextAreaElement).select()"
        />
      </label>
      <span v-if="conflict" role="alert">{{
        ru
          ? 'Блок изменён. Скопируйте правки и откройте его заново.'
          : 'Sample changed. Copy your edits and reopen.'
      }}</span>
    </div>
  </ToolbarMenu>
</template>
