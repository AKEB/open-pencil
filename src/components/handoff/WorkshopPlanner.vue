<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  SHAPE_WITH_TEXT_TYPES,
  isShapeWithTextType
} from '@open-pencil/scene-graph/shape-with-text'

import { downloadBlob } from '@/app/document/io/browser'
import {
  exampleBoard,
  readWorkshopTemplate,
  writeWorkshopTemplate,
  checkedBoard,
  parseWorkshop,
  workshopFile
} from '@/app/editor/handoff/workshop'
import { useShapeKindLabels } from '@/components/shapes/labels'

import GeneratePlan from './GeneratePlan.vue'
import PrototypeFile from './PrototypeFile.vue'
import TeamTemplates from './TeamTemplates.vue'
defineProps<{ ru: boolean }>()
const raw = ref(exampleBoard)
const colors = ref(['#ffe599', '#bdeaff', '#d4f9bf'])
const busy = ref(false),
  failed = ref(false)
const board = computed(() => {
  try {
    return parseWorkshop(raw.value)
  } catch {
    return null
  }
})
const label = useShapeKindLabels()
function setShape(index: number, event: Event) {
  if (!board.value || !(event.target instanceof HTMLSelectElement)) return
  const value = event.target.value
  const next = parseWorkshop(raw.value)
  if (isShapeWithTextType(value)) next.columns[index].shape = value
  else delete next.columns[index].shape
  raw.value = JSON.stringify(next)
}
function share() {
  const template = writeWorkshopTemplate(raw.value, colors.value)
  downloadBlob(new TextEncoder().encode(template), 'workshop.json', 'application/json')
}
const published = computed(() => {
  try {
    return board.value ? writeWorkshopTemplate(raw.value, colors.value) : ''
  } catch {
    return ''
  }
})
function loadBoard(content: string) {
  const template = readWorkshopTemplate(content)
  raw.value = JSON.stringify(template.board)
  colors.value = template.colors
}
function fromTeam(content: string) {
  try {
    loadBoard(content)
    failed.value = false
  } catch {
    failed.value = true
  }
}
async function load(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || busy.value) return
  busy.value = true
  failed.value = false
  try {
    if (file.size > 64000) throw new Error('Template too large')
    loadBoard(await file.text())
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
async function save() {
  if (busy.value || !board.value) return
  busy.value = true
  failed.value = false
  try {
    const data = await workshopFile(raw.value, colors.value)
    downloadBlob(data, 'workshop.fig', 'application/octet-stream')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details data-test-id="workshop-planner">
    <summary>{{ ru ? 'Доска и схема' : 'Workshop and diagram' }}</summary>
    <fieldset class="grid gap-2 py-2" :disabled="busy">
      <label
        >{{ ru ? 'Открыть шаблон доски' : 'Open board template' }}
        <PrototypeFile :ru="ru"
          ><input type="file" class="w-full" accept=".json" @change="load"
        /></PrototypeFile>
      </label>
      <TeamTemplates kind="board" :content="published" :ru="ru" @load="fromTeam" />
      <GeneratePlan
        kind="workshop"
        :ru="ru"
        :example="exampleBoard"
        :validate="checkedBoard"
        @apply="raw = $event"
      />
      <small>{{
        ru
          ? 'В links укажите пары номеров карточек от 1, сверху вниз по колонкам. Пример [1,3] — стрелка от первой к третьей.'
          : 'In links, number cards from 1 down each column. [1,3] connects the first card to the third.'
      }}</small>
      <textarea
        v-model="raw"
        :aria-label="ru ? 'План доски' : 'Board JSON'"
        class="w-full"
        rows="5"
        maxlength="12000"
      />
      <div class="flex gap-1">
        <input
          v-for="(_, i) in colors"
          :key="i"
          v-model="colors[i]"
          type="color"
          class="min-w-0 flex-1"
          :aria-label="(ru ? 'Цвет ' : 'Color ') + (i + 1)"
        />
      </div>
      <template v-if="board">
        <button type="button" @click="share">
          {{ ru ? 'Скачать шаблон доски' : 'Download board template' }}
        </button>
        <strong>{{ board.title }}</strong>
        <div
          v-for="(column, i) in board.columns"
          :key="i"
          class="border-s-4 px-2"
          :style="{ borderColor: colors[i % colors.length] }"
        >
          <b>{{ column.title }}</b>
          <select
            :value="column.shape ?? ''"
            class="w-full"
            :aria-label="(ru ? 'Фигура для ' : 'Shape for ') + column.title"
            @change="setShape(i, $event)"
          >
            <option value="">{{ ru ? 'Стикер' : 'Sticky note' }}</option>
            <option v-for="kind in SHAPE_WITH_TEXT_TYPES" :key="kind" :value="kind">
              {{ label(kind) }}
            </option>
          </select>
          <div v-for="(card, j) in column.cards" :key="j" class="break-words">{{ card }}</div>
        </div>
        <small
          >{{ ru ? 'Связи' : 'Arrows' }}
          {{ board.links.map((l) => l.join(' → ')).join(', ') }}</small
        >
      </template>
      <p v-else role="alert">
        {{
          ru
            ? 'Проверьте JSON, номера стрелок и лимит 48 карточек.'
            : 'Check JSON, arrows and the 48-card limit.'
        }}
      </p>
      <button :disabled="!board" @click="save">
        {{ ru ? 'Скачать доску .fig' : 'Download board .fig' }}
      </button>
      <p v-if="failed" role="alert">
        {{ ru ? 'Не удалось сохранить доску' : 'Could not save board' }}
      </p>
    </fieldset>
  </details>
</template>
