<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { isField, parseRows } from '@/app/editor/handoff/fields'
import { field } from '@/app/editor/handoff/measure'
import { orderSource } from '@/app/editor/handoff/order-source'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import PrototypeFile from './PrototypeFile.vue'
const { id, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const text = ref('')
const start = ref(0)
const cards = ref(false),
  failed = ref(false)
const mode = useSceneComputed(() => {
  const n = store.graph.getNode(id)
  return n && field(n, 'cards') === '1'
})
watch(
  [() => id, mode],
  () => {
    cards.value = !!mode.value
    failed.value = false
  },
  { immediate: true }
)
let job = 0
async function source(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const layer = id,
    request = ++job,
    previous = text.value
  try {
    if (file.size > 131072) throw new Error('Oversized source')
    const value = orderSource(
      new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    )
    if (request !== job || layer !== id || previous !== text.value) return
    text.value = value
    cards.value = true
    failed.value = false
  } catch {
    if (request === job && layer === id) failed.value = true
  }
}
const storedSlot = useSceneComputed(() => {
  const node = store.graph.getNode(id)
  return node ? Number(field(node, 'recordsSlot') || 0) : 0
})
watch(
  storedSlot,
  (value) => {
    start.value = value
  },
  { immediate: true }
)
const saved = useSceneComputed(() => {
  const node = store.graph.getNode(id)
  return node ? field(node, 'records') : undefined
})
watch(
  saved,
  (source) => {
    text.value = source ?? ''
  },
  { immediate: true }
)
const valid = computed(() => parseRows(text.value, cards.value))
const slotsValid = computed(
  () =>
    Number.isInteger(start.value) &&
    start.value >= 0 &&
    start.value + (valid.value?.[0].length ?? 1) <= 33
)
function save(remove = false) {
  const n = store.graph.getNode(id)
  if (
    !n ||
    n.type !== 'RECTANGLE' ||
    n.locked ||
    isField(n) ||
    ((!valid.value || !slotsValid.value) && !remove)
  )
    return
  const pluginData = n.pluginData.filter(
    (p) =>
      p.pluginId !== 'mglabs-handoff' ||
      (p.key !== 'records' && p.key !== 'recordsSlot' && p.key !== 'cards')
  )
  if (!remove) pluginData.push({ pluginId: 'mglabs-handoff', key: 'records', value: text.value })
  if (!remove && cards.value)
    pluginData.push({ pluginId: 'mglabs-handoff', key: 'cards', value: '1' })
  if (!remove && start.value)
    pluginData.push({ pluginId: 'mglabs-handoff', key: 'recordsSlot', value: String(start.value) })
  store.updateNodeWithUndo(id, { pluginData }, 'Prototype records')
}
</script>
<template>
  <details data-test-id="prototype-table">
    <summary>{{ ru ? 'Таблица с поиском' : 'Filterable table' }}</summary>
    <label
      >{{ ru ? 'Обновить из JSON' : 'Refresh from JSON'
      }}<PrototypeFile :ru="ru"
        ><input type="file" accept=".json" class="w-full" @change="source" /></PrototypeFile
    ></label>
    <code class="block break-all">{{
      '{"columns":["id","total"],"items":[{"id":"A","total":30}]}'
    }}</code>
    <small>{{
      ru
        ? 'После применения выбранные столбцы попадут в файл и показ.'
        : 'Applying embeds the selected columns in the file and presentation.'
    }}</small>
    <p v-if="failed" role="alert">
      {{ ru ? 'Проверьте JSON. Таблица сохранена.' : 'Invalid JSON. Previous table kept.' }}
    </p>
    <label
      ><input type="checkbox" v-model="cards" />{{
        ru ? 'Карточка на каждую строку' : 'One card per row'
      }}</label
    >
    <label
      >{{
        ru
          ? 'Вставьте ячейки с заголовками из Excel. До 50 строк и 8 столбцов.'
          : 'Paste cells from Excel with headers. Up to 50 rows and 8 columns.'
      }}
      <textarea
        class="w-full border border-border bg-transparent"
        v-model="text"
        rows="5"
        maxlength="12000"
      />
    </label>
    <small v-if="text && !valid" role="alert">{{
      ru
        ? 'Проверьте заголовки, число столбцов и длину ячеек до 100 символов.'
        : 'Check headers, column count and cell length (100 characters max).'
    }}</small>
    <label
      >{{
        ru
          ? 'Записать столбцы в поля по порядку, начиная с номера (0 — отключить, только редактор и HTML)'
          : 'Copy columns to consecutive fields starting at (0 disables, editor and HTML only)'
      }}
      <AppNumberInput
        min="0"
        max="32"
        v-model="start"
        class="w-full border border-border bg-transparent"
      />
    </label>
    <small v-if="!slotsValid" role="alert">{{
      ru ? 'Нужны свободные номера до 32.' : 'All columns must fit within fields 1–32.'
    }}</small>
    <div class="flex flex-wrap gap-2">
      <button :disabled="!valid || !slotsValid" @click="save()">
        {{ ru ? 'Применить таблицу' : 'Apply table' }}
      </button>
      <button v-if="saved" @click="save(true)">
        {{ ru ? 'Удалить таблицу' : 'Remove table' }}
      </button>
    </div>
    <small>{{
      ru
        ? 'Все строки сохраняются в документе. Используйте тестовые данные.'
        : 'All rows are saved in the design. Use test data.'
    }}</small>
  </details>
</template>
