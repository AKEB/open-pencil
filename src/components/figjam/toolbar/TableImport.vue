<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { clipboardTable, resolveEditorProfile } from '@open-pencil/core'

import { useEditorStore } from '@/app/editor/active-store'

defineProps<{ ru: boolean }>()
const emit = defineEmits<{ done: [] }>()
const store = useEditorStore()
const raw = ref(''),
  sort = ref(-1),
  reverse = ref(false),
  busy = ref(false),
  failed = ref(false)
watch(raw, () => {
  sort.value = -1
  reverse.value = false
  failed.value = false
})
function order(i: number) {
  if (sort.value === i && reverse.value) {
    sort.value = -1
    reverse.value = false
    return
  }
  reverse.value = i === sort.value
  sort.value = i
}
const rows = computed(() => {
  const parsed = clipboardTable(raw.value)
  if (!parsed || sort.value < 0) return parsed
  const [head, ...items] = parsed
  const collator = new Intl.Collator(undefined, { numeric: true })
  const key = sort.value
  items.sort((a, b) => collator.compare(a[key], b[key]) * (reverse.value ? -1 : 1))
  return [head, ...items]
})
async function place() {
  const profile = resolveEditorProfile(store.state)
  const anchor = store.state.selectedIds.values().next().value
  const table = rows.value
  if (!anchor || !table || busy.value || !profile.edits || !profile.tools?.has('STICKY')) return
  busy.value = true
  try {
    const box = store.graph.getAbsoluteBounds(anchor)
    const text =
      sort.value < 0
        ? raw.value
        : table
            .map((line) => line.map((value) => '"' + value.replaceAll('"', '""') + '"').join('\t'))
            .join('\n')
    if (!clipboardTable(text)) throw new Error('Table too large')
    const id = await store.pasteText(
      text,
      box.x + box.width + 48 + table[0].length * 100,
      box.y + box.height / 2
    )
    if (!id) throw new Error('Table not inserted')
    raw.value = ''
    emit('done')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details>
    <summary>{{ ru ? 'Импорт таблицы' : 'Import table' }}</summary>
    <label
      >{{ ru ? 'CSV или TSV' : 'CSV or TSV'
      }}<textarea
        v-model="raw"
        class="w-full bg-transparent"
        rows="3"
        :disabled="busy"
        @paste.stop
      />
    </label>
    <small v-if="raw && !rows" role="alert">{{
      ru
        ? 'Проверьте кавычки и число столбцов. До 1000 ячеек.'
        : 'Check quotes and column count. Up to 1000 cells.'
    }}</small>
    <template v-if="rows">
      <p>
        {{ rows.length }} × {{ rows[0].length }} ·
        {{ ru ? 'Сортировка по заголовку' : 'Click a heading to sort' }}
      </p>
      <div class="max-h-36 overflow-auto">
        <table>
          <thead>
            <tr>
              <th
                v-for="(heading, i) in rows[0]"
                :key="i"
                :aria-sort="sort !== i ? 'none' : reverse ? 'descending' : 'ascending'"
              >
                <button type="button" class="p-1" @click="order(i)">
                  {{ heading || i + 1 }}{{ sort === i ? (reverse ? ' ↓' : ' ↑') : '' }}
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in rows.slice(1)" :key="i">
              <td
                v-for="(value, j) in row"
                :key="j"
                class="max-w-48 border border-border p-1 break-words whitespace-pre-wrap"
              >
                {{ value }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <button type="button" :disabled="!rows || busy" @click="place">
      {{ ru ? 'Вставить таблицу' : 'Insert table' }}
    </button>
    <p v-if="failed" role="alert">
      {{ ru ? 'Не удалось вставить таблицу' : 'Could not insert table' }}
    </p>
  </details>
</template>
