<script setup lang="ts">
import { computed, ref, useTemplateRef, onBeforeUnmount, watch } from 'vue'

import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { useEditorStore } from '@/app/editor/active-store'
import { pixelDiff, compareRegions, focusRegions } from '@/app/editor/handoff/pixels'
import { descendants } from '@/app/editor/handoff/playback'

const { id: inputId, ru: inputRu } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const preview = useTemplateRef('preview')
const tolerance = ref(20),
  message = ref(''),
  busy = ref(false)
const differences = ref<ReturnType<typeof compareRegions>['items']>([])
const skipped = ref(0),
  total = ref(0)
const expanded = ref(false),
  selected = ref<string[]>([]),
  filter = ref(''),
  offset = ref(0),
  remaining = ref(0)
const layers = computed(() => {
  void store.state.sceneVersion
  const root = store.graph.getNode(inputId)
  return root ? descendants(store.graph, root).filter((n) => !n.childIds.length && n.visible) : []
})
const options = computed(() =>
  layers.value
    .filter((n) => n.name.toLowerCase().includes(filter.value.trim().toLowerCase()))
    .slice(0, 60)
)
const chosen = computed(() => {
  const keys = new Set(selected.value)
  return keys.size ? layers.value.filter((node) => keys.has(node.id)) : layers.value
})
let job = 0
const file = ref<File>()
onBeforeUnmount(() => {
  job++
})
function clearReport() {
  job++
  busy.value = false
  differences.value = []
  skipped.value = 0
  remaining.value = 0
  total.value = 0
  offset.value = 0
  message.value = ''
  if (preview.value) preview.value.width = 1
}
watch([() => inputId, () => store.state.sceneVersion], () => {
  clearReport()
  selected.value = []
})
watch(selected, clearReport)
function supportedImage(image: File) {
  return image.size <= 16000000 && ['image/png', 'image/jpeg', 'image/webp'].includes(image.type)
}
function summary(diff: ReturnType<typeof pixelDiff>, focused: boolean, compared: number) {
  const pct = (count: number) => ((count * 100) / compared).toFixed(2) + '%'
  return (
    (focused ? (inputRu ? 'Области · ' : 'Areas · ') + compared + ' px · ' : '') +
    (inputRu ? 'Розовый · цвет или форма ' : 'Pink · color or shape ') +
    pct(diff.changed) +
    (inputRu ? ' · Жёлтый · возможный сдвиг до 2 px ' : ' · Amber · possible shift up to 2 px ') +
    pct(diff.shifted) +
    (inputRu ? ' · Синий · прозрачность или сглаживание ' : ' · Blue · opacity or antialiasing ') +
    pct(diff.uncertain)
  )
}
function comparisonInputs() {
  const n = store.graph.getNode(inputId)
  const canvas = preview.value
  const context = canvas?.getContext('2d', { willReadFrequently: true })
  const image = file.value
  if (!n || !canvas || !context || !image) return
  return { n, canvas, context, image }
}
async function run(start = 0) {
  const current = ++job
  const inputs = comparisonInputs()
  if (!inputs) return
  const { n, canvas, context, image } = inputs
  remaining.value = 0
  offset.value = start
  busy.value = true
  message.value = ''
  differences.value = []
  skipped.value = 0
  total.value = 0
  const revision = store.state.sceneVersion
  const bitmaps: ImageBitmap[] = []
  canvas.width = 1
  try {
    if (!supportedImage(image)) throw new Error('Unable to complete Screenshot Diff operation')
    const bytes = await store.renderExportImage(
      [n.id],
      Math.min(1, 1440 / Math.max(n.width, n.height)),
      'PNG',
      store.state.currentPageId,
      { useAbsoluteBounds: true }
    )
    if (!bytes) throw new Error('Unable to complete Screenshot Diff operation')
    const design = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/png' }))
    bitmaps.push(design)
    const shot = await createImageBitmap(image)
    bitmaps.push(shot)
    if (job !== current) return
    if (
      store.state.sceneVersion !== revision ||
      Math.abs((shot.width * design.height) / (shot.height * design.width) - 1) > 0.01
    )
      throw new Error('Unable to complete Screenshot Diff operation')
    const w = (canvas.width = design.width),
      h = (canvas.height = design.height)
    const pixels = (bitmap: ImageBitmap) => {
      context.clearRect(0, 0, w, h)
      context.drawImage(bitmap, 0, 0, w, h)
      return context.getImageData(0, 0, w, h)
    }
    const base = pixels(design)
    const actual = pixels(shot).data
    const root = getAxisAlignedWorldBounds(n, store.graph)
    const all = chosen.value.slice(start)
    const regions = all.slice(0, 500).map((c) => {
      const b = getAxisAlignedWorldBounds(c, store.graph)
      return {
        name: c.name,
        x: ((b.x - root.x) * w) / root.width,
        y: ((b.y - root.y) * h) / root.height,
        width: (b.width * w) / root.width,
        height: (b.height * h) / root.height
      }
    })
    const report = compareRegions(
      base.data,
      actual,
      w,
      tolerance.value,
      regions,
      expanded.value ? 16 : 8
    )
    const processed = regions.length - report.skipped
    const focused = selected.value.length > 0 || start > 0
    const area = focused
      ? focusRegions(base.data, actual, w, regions.slice(0, processed))
      : { data: actual, compared: w * h }
    if (!area.compared) {
      message.value = inputRu
        ? 'В выбранной области нет пикселей'
        : 'No pixels in the selected area'
      canvas.width = 1
      return
    }
    remaining.value = processed
    differences.value = report.items
    skipped.value = all.length - regions.length + report.skipped
    total.value = report.total
    const diff = pixelDiff(base.data, area.data, w, tolerance.value)
    base.data.set(diff.result)
    context.putImageData(base, 0, 0)
    message.value = summary(diff, focused, area.compared)
  } catch {
    if (job !== current) return
    canvas.width = 1
    message.value = inputRu
      ? 'Проверьте пропорции, формат и размер файла (до 16 МБ).'
      : 'Check proportions, format and size (up to 16 MB).'
  } finally {
    for (const bitmap of bitmaps) bitmap.close()
    if (job === current) busy.value = false
  }
}
</script>
<template>
  <details>
    <summary class="cursor-pointer">
      {{ ru ? 'Сверить со скриншотом' : 'Compare screenshot' }}
    </summary>
    <div class="grid grid-cols-1 gap-2 py-2">
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        data-test-id="screen-upload"
        :disabled="busy"
        @change="
          (e) => {
            clearReport()
            file = (e.target as HTMLInputElement).files?.[0]
            run()
          }
        "
      />
      <label
        >{{ ru ? 'Допуск' : 'Tolerance' }} {{ tolerance }}
        <input
          v-model.number="tolerance"
          type="range"
          min="0"
          max="128"
          :disabled="busy"
          @change="run()"
      /></label>
      <details v-if="layers.length">
        <summary class="cursor-pointer">
          {{ ru ? 'Выбрать области' : 'Choose areas' }} ·
          {{ selected.length || (ru ? 'Все' : 'All') }}
        </summary>
        <input
          type="search"
          v-model="filter"
          :placeholder="ru ? 'Поиск слоёв' : 'Search layers'"
          data-test-id="diff-find"
        />
        <div class="max-h-36 overflow-auto">
          <label v-for="layer in options" :key="layer.id" class="block">
            <input
              type="checkbox"
              v-model="selected"
              :value="layer.id"
              :disabled="busy"
              data-test-id="diff-area"
            />
            {{ layer.name }}
          </label>
        </div>
        <small v-if="options.length === 60">{{
          ru ? 'Показаны первые 60. Уточните поиск.' : 'First 60 shown. Refine the search.'
        }}</small>
        <button type="button" :disabled="busy || !selected.length" @click="selected = []">
          {{ ru ? 'Сбросить выбор' : 'Clear selection' }}
        </button>
      </details>
      <label
        ><input type="checkbox" v-model="expanded" :disabled="busy" @change="clearReport" />
        {{ ru ? 'Расширить поиск сдвига до ±16 px' : 'Extend shift search to ±16 px' }}</label
      >
      <button type="button" :disabled="busy || !file" data-test-id="diff-run" @click="run()">
        {{ ru ? 'Сравнить' : 'Compare' }}
      </button>
      <canvas ref="preview" class="w-full" height="1" />
      <output>{{ message }}</output>
      <small v-if="skipped" role="status"
        >{{ ru ? 'Лимит сравнения. Не проверено областей' : 'Comparison limit. Unchecked areas' }} ·
        {{ skipped }}</small
      >
      <button v-if="skipped && remaining" type="button" @click="run(offset + remaining)">
        {{ ru ? 'Проверить оставшиеся области' : 'Check remaining areas' }}
      </button>
      <small v-if="offset"
        >{{ ru ? 'Проверено в этой группе' : 'Checked in this batch' }} · {{ offset + 1 }}–{{
          offset + remaining
        }}</small
      >
      <small v-if="total"
        >{{ ru ? 'Показано отличий' : 'Differences shown' }} · {{ differences.length }} /
        {{ total }}</small
      >
      <small v-if="differences.length">{{
        ru
          ? 'До 12 областей. Сдвиг по каждой оси до ±' + (expanded ? 16 : 8) + ' px.'
          : 'Up to 12 areas. Shift within ±' + (expanded ? 16 : 8) + ' px per axis.'
      }}</small>
      <div v-for="(item, i) in differences" :key="i" data-test-id="layer-difference">
        {{ item.name }} · {{ item.count }} px ·
        <span v-if="!item.offset && !item.outOfRange">{{
          ru ? 'Сдвиг не определён · ' : 'Shift undetermined · '
        }}</span>
        <strong v-if="item.outOfRange"
          >{{
            (ru ? 'Возможный сдвиг за пределами ±' : 'Possible shift beyond ±') +
            (expanded ? 16 : 8) +
            ' px'
          }}
          ·
        </strong>
        {{
          item.offset
            ? 'Δ x, y ≈ ' + item.offset.join(', ')
            : (ru ? 'Первый пиксель RGBA ' : 'First RGBA pixel ') + item.sample
        }}
      </div>
    </div>
  </details>
</template>
