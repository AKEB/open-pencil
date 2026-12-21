<script setup lang="ts">
import { ref, useTemplateRef, onBeforeUnmount } from 'vue'

import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { useEditorStore } from '@/app/editor/active-store'
import { pixelDiff, compareRegions } from '@/app/editor/handoff/pixels'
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
let job = 0
let file: File | undefined
onBeforeUnmount(() => {
  job++
})
async function run() {
  const current = ++job
  const n = store.graph.getNode(inputId)
  const canvas = preview.value
  const context = canvas?.getContext('2d', { willReadFrequently: true })
  if (!n || !canvas || !context || !file) return
  busy.value = true
  message.value = ''
  differences.value = []
  skipped.value = 0
  total.value = 0
  const revision = store.state.sceneVersion
  const bitmaps: ImageBitmap[] = []
  canvas.width = 1
  try {
    if (file.size > 16000000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      throw new Error('Unable to complete Screenshot Diff operation')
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
    const shot = await createImageBitmap(file)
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
    const all = descendants(store.graph, n).filter((c) => !c.childIds.length)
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
    const report = compareRegions(base.data, actual, w, tolerance.value, regions)
    differences.value = report.items
    skipped.value = all.length - regions.length + report.skipped
    total.value = report.total
    const diff = pixelDiff(base.data, actual, w, tolerance.value)
    base.data.set(diff.result)
    context.putImageData(base, 0, 0)
    const pct = (count: number) => ((count * 100) / (w * h)).toFixed(2) + '%'
    message.value =
      (inputRu ? 'Розовый · цвет или форма ' : 'Pink · color or shape ') +
      pct(diff.changed) +
      (inputRu ? ' · Жёлтый · возможный сдвиг до 2 px ' : ' · Amber · possible shift up to 2 px ') +
      pct(diff.shifted) +
      (inputRu
        ? ' · Синий · прозрачность или сглаживание '
        : ' · Blue · opacity or antialiasing ') +
      pct(diff.uncertain)
  } catch {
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
          @change="run"
      /></label>
      <canvas ref="preview" class="w-full" height="1" />
      <output>{{ message }}</output>
      <small v-if="skipped" role="status"
        >{{ ru ? 'Лимит сравнения. Не проверено областей' : 'Comparison limit. Unchecked areas' }} ·
        {{ skipped }}</small
      >
      <small v-if="total"
        >{{ ru ? 'Показано отличий' : 'Differences shown' }} · {{ differences.length }} /
        {{ total }}</small
      >
      <small v-if="differences.length">{{
        ru
          ? 'До 12 областей слоёв. Оценка сдвига в пределах ±8 px по каждой оси.'
          : 'Up to 12 layer areas. Estimated shift within ±8 px per axis.'
      }}</small>
      <div v-for="(item, i) in differences" :key="i" data-test-id="layer-difference">
        {{ item.name }} · {{ item.count }} px ·
        <strong v-if="item.outOfRange"
          >{{ ru ? 'Возможный сдвиг за пределами ±8 px' : 'Possible shift beyond ±8 px' }} ·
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
