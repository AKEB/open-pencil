<script setup lang="ts">
import { uniq } from 'es-toolkit'
import { computed, ref } from 'vue'

import type { FormRegion } from '@/app/editor/handoff/fields'
const { box, rows } = defineProps<{ box: FormRegion; rows: string[][] }>()
const emit = defineEmits<{ answer: [number, string] }>()
const query = ref('')
const selected = ref<number>()
const choices = computed(() => rows[0].map((_, i) => uniq(rows.slice(1).map((row) => row[i]))))
const filters = ref<number[]>([])

function choose(row: string[]) {
  const index = rows.indexOf(row)
  selected.value = selected.value === index ? undefined : index
  const start = box.slot
  if (start)
    row.forEach((cell, i) => emit('answer', start + i, selected.value === undefined ? '' : cell))
}
const visible = computed(() =>
  rows
    .slice(1)
    .filter(
      (row) =>
        row.every(
          (value, i) => !filters.value[i] || value === choices.value[i][filters.value[i] - 1]
        ) && row.some((value) => value.toLowerCase().includes(query.value.trim().toLowerCase()))
    )
)
</script>
<template>
  <section
    class="absolute overflow-auto bg-white text-xs text-black"
    :style="{ left: box.x + '%', top: box.y + '%', width: box.w + '%', height: box.h + '%' }"
    @click.stop
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
    @wheel.stop
    @keydown.stop
  >
    <input
      type="search"
      aria-label="Filter"
      placeholder="⌕"
      autocomplete="off"
      maxlength="100"
      class="sticky top-0 w-full border bg-white p-1"
      v-model="query"
    />
    <div class="flex flex-wrap gap-1">
      <select
        v-for="(title, i) in rows[0]"
        :key="i"
        class="max-w-full rounded border p-1"
        :aria-label="'Filter by ' + title"
        :value="filters[i] || ''"
        @change="filters[i] = Number(($event.target as HTMLSelectElement).value)"
        @keydown.stop
      >
        <option value="">{{ title }}</option>
        <option v-for="(value, j) in choices[i]" :key="j" :value="j + 1">{{ value || '∅' }}</option>
      </select>
    </div>
    <template v-if="box.cards">
      <p v-if="!visible.length" role="status">0</p>
      <button
        v-for="row in visible"
        :key="rows.indexOf(row)"
        class="my-2 grid w-full gap-1 rounded-lg border border-border p-2 text-start"
        :aria-pressed="selected === rows.indexOf(row)"
        :style="{ backgroundColor: selected === rows.indexOf(row) ? '#dbeafe' : undefined }"
        @click="choose(row)"
      >
        <span v-for="(value, j) in row" :key="j" class="break-words"
          ><b>{{ rows[0][j] }}</b> {{ value }}</span
        >
      </button>
    </template>
    <table v-else class="w-full text-start">
      <thead>
        <tr>
          <th v-for="(title, j) in rows[0]" :key="j" class="border p-1">{{ title }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in visible"
          :key="rows.indexOf(row)"
          :aria-selected="selected === rows.indexOf(row)"
          tabindex="0"
          class="cursor-pointer"
          :style="{ backgroundColor: selected === rows.indexOf(row) ? '#dbeafe' : undefined }"
          @click="choose(row)"
          @keydown.enter.prevent="choose(row)"
          @keydown.space.prevent="choose(row)"
        >
          <td v-for="(value, j) in row" :key="j" class="border p-1">{{ value }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
