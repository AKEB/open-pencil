<script setup lang="ts">
import { ref, useTemplateRef, watch, onScopeDispose } from 'vue'

import { chargeLocalRequest, localOnly } from '@/app/ai/models/local-policy'
import { useEditorStore } from '@/app/editor/active-store'
import { applyHealing, healMask } from '@/app/editor/handoff/heal'
import { requestInpaint, compositeEdit } from '@/app/editor/handoff/inpaint'
import { bitmap, canvas2D, savePNG } from '@/app/editor/handoff/photo-bitmap'
import { thumbnail } from '@/app/editor/handoff/photo-search'

import PhotoMatches from './PhotoMatches.vue'

const { id, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const display = useTemplateRef('display')
const learn = ref(true)
const preserveAlpha = ref(true)
const brush = ref(6)
const revision = ref(0)
function query() {
  if (!source || !mask) throw new Error('Missing photo')
  return thumbnail(source, mask.getImageData(0, 0, source.width, source.height).data)
}

const preview = ref(false),
  loaded = ref(false),
  failed = ref(false),
  busy = ref(false),
  marked = ref(false)
let source: ImageData | undefined,
  hash = '',
  mask: CanvasRenderingContext2D | undefined,
  epoch = 0,
  stroke: number | undefined
const endpoint: string | undefined =
  localOnly && import.meta.env.VITE_MGLABS_AI_ALLOW_MEDIA === 'on'
    ? import.meta.env.VITE_MGLABS_INPAINT_ORIGIN
    : undefined
const prompt = ref('')
let pending: AbortController | undefined
const LOCAL_INPAINT_TIMEOUT_MS = 120000
async function generate() {
  if (!endpoint || !mask || !source || !display.value || busy.value || !marked.value) return
  const original = source
  const { width, height } = original
  const job = ++epoch
  const abort = new AbortController()
  pending = abort
  busy.value = true
  try {
    const selection = mask.getImageData(0, 0, width, height)
    const buffer = canvas2D()
    buffer.canvas.width = width
    buffer.canvas.height = height
    buffer.putImageData(original, 0, 0)
    const image = await savePNG(buffer.canvas)
    const matte = new ImageData(width, height)
    for (let i = 0; i < matte.data.length; i += 4) {
      matte.data.fill(selection.data[i + 3], i, i + 3)
      matte.data[i + 3] = 255
    }
    buffer.putImageData(matte, 0, 0)
    const bytes = await requestInpaint(
      endpoint,
      { image, mask: await savePNG(buffer.canvas), width, height, prompt: prompt.value },
      AbortSignal.any([abort.signal, AbortSignal.timeout(LOCAL_INPAINT_TIMEOUT_MS)]),
      chargeLocalRequest,
      globalThis.fetch.bind(globalThis)
    )
    const result = await bitmap(bytes)
    if (job !== epoch || !display.value || store.graph.getNode(id)?.fills[0]?.imageHash !== hash)
      return
    const pixels = compositeEdit(original, selection, result, preserveAlpha.value)
    canvas2D(display.value).putImageData(new ImageData(pixels, width, height), 0, 0)
    preview.value = true
    failed.value = false
  } catch {
    if (job === epoch) failed.value = true
  } finally {
    if (job === epoch) {
      busy.value = false
      pending = undefined
    }
  }
}
function reset() {
  pending?.abort()
  pending = undefined
  prompt.value = ''
  epoch++
  source = undefined
  mask = undefined
  stroke = undefined
  loaded.value = false
  failed.value = false
  busy.value = false
  marked.value = false
  preview.value = false
  display.value?.getContext('2d')?.clearRect(0, 0, display.value.width, display.value.height)
}
onScopeDispose(reset)
async function show(event: Event) {
  reset()
  if ((event.target as HTMLDetailsElement).open) await load()
}
async function load() {
  const job = ++epoch
  busy.value = true
  try {
    const key = store.graph.getNode(id)?.fills[0]?.imageHash
    const bytes = key && store.graph.images.get(key)
    if (!key || !bytes) throw new Error('Photo missing')
    const img = await bitmap(bytes)
    const canvas = display.value
    if (!canvas || job !== epoch || store.graph.getNode(id)?.fills[0]?.imageHash !== key) return
    hash = key
    source = img
    mask = canvas2D()
    canvas.width = mask.canvas.width = img.width
    canvas.height = mask.canvas.height = img.height
    clear()
    loaded.value = true
  } catch {
    if (job === epoch) failed.value = true
  } finally {
    if (job === epoch) busy.value = false
  }
}
watch(() => id, reset, { flush: 'sync' })
watch(
  () => store.state.sceneVersion,
  () => {
    if (loaded.value && store.graph.getNode(id)?.fills[0]?.imageHash !== hash) reset()
  }
)
function clear() {
  if (!source || !mask || !display.value) return
  mask.clearRect(0, 0, source.width, source.height)
  canvas2D(display.value).putImageData(source, 0, 0)
  preview.value = false
  marked.value = false
  failed.value = false
  stroke = undefined
}
function point(event: PointerEvent) {
  const canvas = display.value
  if (!canvas || !source || !mask || preview.value || busy.value) return
  const start = event.type === 'pointerdown'
  if (start && stroke === undefined && event.button === 0) {
    stroke = event.pointerId
    canvas.setPointerCapture(stroke)
  }
  if (stroke !== event.pointerId) return
  const area = canvas.getBoundingClientRect()
  const x = ((event.clientX - area.left) * canvas.width) / area.width,
    y = ((event.clientY - area.top) * canvas.height) / area.height
  for (const ctx of [mask, canvas2D(canvas)]) {
    ctx.lineWidth = Math.max(1, (brush.value * Math.min(canvas.width, canvas.height)) / 100)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    // The overlay is translucent for the editor, the model needs full coverage.
    ctx.strokeStyle = ctx === mask ? '#ffffff' : '#ff377a96'
    if (start) {
      ctx.beginPath()
      ctx.moveTo(x, y)
    }
    ctx.lineTo(x + 0.001, y)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x, y)
  }
  if (start) revision.value++
  marked.value = true
}
function render() {
  const canvas = display.value
  if (!canvas || !source || !mask) return
  try {
    const { width, height } = source
    const rgba = mask.getImageData(0, 0, width, height).data
    const selected = new Uint8Array(width * height)
    for (let i = 0; i < selected.length; i++) selected[i] = rgba[i * 4 + 3] > 0 ? 1 : 0
    const next = healMask(source.data, selected, width, height, learn.value, preserveAlpha.value)
    canvas2D(canvas).putImageData(new ImageData(next, width, height), 0, 0)
    preview.value = true
    failed.value = false
  } catch {
    failed.value = true
  }
}
async function apply() {
  if (!preview.value || !display.value || busy.value) return
  const job = epoch
  busy.value = true
  try {
    const png = await savePNG(display.value)
    if (job !== epoch) return
    applyHealing(store, id, hash, png)
    reset()
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details data-test-id="heal" @toggle="show">
    <summary>{{ ru ? 'Убрать объект кистью' : 'Remove a spot' }}</summary>
    <p>
      {{
        ru
          ? 'Закрасьте объект на исходнике. Цвет берётся по краям маски. Обработка на устройстве, PNG или JPEG до 4 Мп.'
          : 'Brush over the object on the original. Fill from surrounding colours on this device. PNG or JPEG up to 4 MP.'
      }}
    </p>
    <canvas
      ref="display"
      v-show="loaded"
      class="w-full touch-none cursor-crosshair"
      @pointerdown.prevent="point"
      @pointermove.prevent="point"
      @lostpointercapture="stroke = undefined"
      @pointercancel="stroke = undefined"
      @pointerup="stroke = undefined"
    />
    <div class="grid gap-1">
      <label
        >{{ ru ? 'Кисть' : 'Brush' }} {{ brush }}%
        <input type="range" min="1" max="36" v-model.number="brush"
      /></label>
      <label v-if="!preview"
        ><input type="checkbox" v-model="learn" />{{
          ru ? 'Подобрать градиент или текстуру на устройстве' : 'Match gradient or texture locally'
        }}</label
      >
      <label v-if="!preview"
        ><input type="checkbox" v-model="preserveAlpha" />{{
          ru ? 'Сохранить прозрачность под кистью' : 'Keep transparency under brush'
        }}</label
      >
      <button v-if="!loaded" :disabled="busy" @click="load">
        {{ ru ? 'Загрузить оригинал' : 'Load original' }}
      </button>
      <PhotoMatches v-if="marked && !preview" :key="revision" :id="id" :ru="ru" :query="query" />
      <fieldset v-if="endpoint && marked && !preview" :disabled="busy">
        <label
          >{{ ru ? 'Генеративная замена по маске' : 'Generative replacement'
          }}<input maxlength="500" v-model="prompt" class="w-full border"
        /></label>
        <small
          >{{
            ru
              ? 'Модель получит исходное фото целиком, маску и описание.'
              : 'The model receives the full photo, mask and prompt.'
          }}
          {{ endpoint }}</small
        >
        <button :disabled="!prompt.trim()" @click="generate">
          {{ ru ? 'Передать локальной модели и показать' : 'Send to local model and preview' }}
        </button>
      </fieldset>
      <button v-if="busy && pending" @click="reset">{{ ru ? 'Отменить' : 'Cancel' }}</button>
      <button v-if="marked && !preview" :disabled="busy" @click="render">
        {{ ru ? 'Показать без объекта' : 'Preview repair' }}
      </button>
      <button v-if="preview" :disabled="busy" @click="apply">
        {{ ru ? 'Применить к этому слою' : 'Apply to this layer' }}
      </button>
      <button v-if="marked" :disabled="busy" @click="clear">
        {{ ru ? 'Очистить маску' : 'Clear mask' }}
      </button>
      <p v-if="failed" role="alert">
        {{ ru ? 'Проверьте размер, выделение и маску.' : 'Check size, selection and mask.' }}
      </p>
    </div>
  </details>
</template>
