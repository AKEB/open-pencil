<script setup lang="ts">
import { defineComponent, h, computed, ref, shallowRef, useTemplateRef, onBeforeUnmount } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { isCloudBinding } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import {
  baseline,
  comparisonView,
  snapshot,
  png,
  compare,
  type Version,
  type ChangeKind
} from '@/app/editor/handoff/versions'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'

import RevisionPicker from './RevisionPicker.vue'
const { id: layerId, ru, editable } = defineProps<{ id: string; ru: boolean; editable: boolean }>()
const store = useEditorStore()
const cloud = computed(() => isCloudBinding(store.getStorageBinding()))
const title = ref('')
const saved = useSceneComputed(() => {
  const node = store.graph.getNode(layerId)
  return node ? baseline(node) : null
})
const differences = useSceneComputed(() => {
  const n = store.graph.getNode(layerId)
  return !cloud.value && n && saved.value
    ? compare(saved.value.layers, snapshot(store.graph, n).layers).length
    : undefined
})
const author = ref('')
const pending = ref(false),
  error = ref('')
const current = shallowRef<Version>()
const original = shallowRef<Version>()
useOverlayOpen(() => !!current.value)
function clearComparison() {
  current.value = undefined
  original.value = undefined
}
function removeBaseline() {
  if (editable && window.confirm(ru ? 'Удалить эталон из макета?' : 'Remove the saved baseline?'))
    store.writeHandoff([{ id: layerId, key: 'baseline', value: null }])
}
const dialog = useTemplateRef('dialog')
const revision = ref(-1)
const stale = computed(() => revision.value !== store.state.sceneVersion)
const zoom = ref(1),
  x = ref(0),
  y = ref(0)
const filter = ref('')
const overlap = ref(false),
  blend = ref(50)
const active = ref('')
let disposed = false
onBeforeUnmount(() => {
  disposed = true
  dialog.value?.close()
})
const kinds: Record<ChangeKind, string[]> = {
  added: ['Добавлен', 'Added'],
  removed: ['Удалён', 'Removed'],
  moved: ['Перемещён', 'Moved'],
  order: ['Порядок', 'Order'],
  properties: ['Свойства', 'Properties']
}
const changes = computed(() =>
  original.value && current.value ? compare(original.value.layers, current.value.layers) : []
)
const filtered = computed(() =>
  changes.value.filter((c) => !filter.value || filter.value === c.kind)
)
const views = computed(() =>
  original.value && current.value ? [original.value, current.value] : []
)
const size = computed(() => ({
  w: views.value.reduce((max, v) => Math.max(max, v.layers[0].width), 1),
  h: views.value.reduce((max, v) => Math.max(max, v.layers[0].height), 1)
}))
// A zoomable coordinate system shared by the image and its layer hit regions.
const VersionViewport = defineComponent({
  setup(_, { slots }) {
    return () => h('svg', {}, slots.default?.())
  }
})
const viewports = computed(() =>
  comparisonView(
    size.value.w,
    size.value.h,
    zoom.value,
    x.value,
    y.value,
    overlap.value,
    blend.value
  )
)
function navigate(e: KeyboardEvent) {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const step = (e.shiftKey ? 80 : 16) / zoom.value
  switch (e.key) {
    case 'ArrowLeft':
      x.value -= step
      break
    case 'ArrowRight':
      x.value += step
      break
    case 'ArrowUp':
      y.value -= step
      break
    case 'ArrowDown':
      y.value += step
      break
    case '+':
    case '=':
      enlarge(1.25)
      break
    case '-':
      enlarge(0.8)
      break
    case '0':
      reset()
      break
    default:
      return
  }
  e.preventDefault()
}
function reset() {
  zoom.value = 1
  x.value = 0
  y.value = 0
  active.value = ''
}
let gesture:
  | { id: number; left: number; top: number; x: number; y: number; scale: number }
  | undefined
function startPan(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary) return
  const svg = e.currentTarget as SVGSVGElement
  const scale = svg.getScreenCTM()?.a
  if (!scale) return
  e.preventDefault()
  svg.setPointerCapture(e.pointerId)
  gesture = { id: e.pointerId, left: e.clientX, top: e.clientY, x: x.value, y: y.value, scale }
}
function pan(e: PointerEvent) {
  if (!gesture || gesture.id !== e.pointerId) return
  x.value = gesture.x - (e.clientX - gesture.left) / gesture.scale
  y.value = gesture.y - (e.clientY - gesture.top) / gesture.scale
}
function endPan(e: PointerEvent) {
  if (gesture?.id === e.pointerId) gesture = undefined
}
function enlarge(k: number) {
  zoom.value = Math.min(12, Math.max(0.25, zoom.value * k))
}
function go(id: string) {
  dialog.value?.close()
  if (!stale.value) void focusNodesOnTheirPage(store, [id])
}
function invalidate() {
  if (dialog.value?.open) dialog.value.close()
}
function reportCaptureError(e: unknown) {
  if (e instanceof Error && e.message === 'size') {
    error.value = ru ? 'Снимок больше 2,2 МБ' : 'Snapshot exceeds 2.2 MB'
    return
  }
  error.value = ru
    ? 'Экран изменился или недоступен. Повторите попытку.'
    : 'Screen changed or unavailable. Try again.'
}
async function capture(id: string, root: Version['layers'][number]) {
  if (!root.width || !root.height) throw new Error('Empty screen')
  const bytes = await store.renderExportImage(
    [id],
    Math.min(2, 1600 / Math.max(root.width, root.height)),
    'PNG',
    store.state.currentPageId,
    { useAbsoluteBounds: true }
  )
  if (!bytes) throw new Error('Image unavailable')
  return png(bytes)
}
async function run(write: boolean, previous?: Version, caption = '') {
  if (pending.value || (write && !editable)) return
  const n = store.graph.getNode(layerId)
  if (!n) return
  const version = store.state.sceneVersion
  if (
    write &&
    saved.value !== null &&
    !window.confirm(
      ru ? 'Заменить эталон текущим экраном?' : 'Replace the baseline with this screen?'
    )
  )
    return
  pending.value = true
  error.value = ''
  try {
    const { layers, markers } = snapshot(store.graph, n)
    const image = await capture(n.id, layers[0])
    if (disposed || store.state.sceneVersion !== version)
      throw new Error('Screen changed during capture')
    const item = {
      layers,
      image,
      author: author.value.trim(),
      version: crypto.randomUUID(),
      date: new Date().toISOString()
    }
    if (write) {
      if (!editable || !item.author) return
      store.writeHandoff([...markers, { id: n.id, key: 'baseline', value: JSON.stringify(item) }])
      dialog.value?.close()
      current.value = undefined
    } else {
      revision.value = version
      title.value = caption
      original.value = previous ?? saved.value ?? undefined
      current.value = item
      filter.value = ''
      reset()
      dialog.value?.showModal()
    }
  } catch (e) {
    reportCaptureError(e)
  } finally {
    pending.value = false
  }
}
</script>
<template>
  <div class="grid min-w-0 gap-2 border-t border-border pt-2">
    <RevisionPicker
      :id="id"
      :ru="ru"
      :editable="editable"
      :busy="pending"
      @compare="(version, caption) => run(false, version, caption)"
      @invalidate="invalidate"
    />
    <template v-if="!cloud">
      <strong>{{ ru ? 'Эталон передачи' : 'Handoff baseline' }}</strong>
      <span v-if="saved" class="break-words text-muted"
        >{{ saved.author }} · {{ new Date(saved.date).toLocaleString() }} ·
        {{ saved.version.slice(0, 8) }}</span
      >
      <span v-else class="text-muted">{{
        saved === null
          ? ru
            ? 'Эталон не задан'
            : 'No baseline'
          : ru
            ? 'Эталон повреждён'
            : 'Invalid baseline'
      }}</span>
      <span v-if="differences !== undefined"
        >{{ ru ? 'Изменений' : 'Changes' }} · {{ differences }}</span
      >
      <button
        v-if="saved"
        data-test-id="compare-open"
        class="rounded bg-accent p-1 text-white"
        :disabled="pending"
        @click="run(false)"
      >
        {{ ru ? 'Сравнить версии' : 'Compare versions' }}
      </button>
      <template v-if="editable">
        <small class="text-muted">{{
          ru
            ? 'Снимок и свойства слоёв останутся в файле, включая удалённые позднее данные.'
            : 'The file retains this snapshot and layer properties, including data deleted later.'
        }}</small>
        <button v-if="saved !== null" class="text-muted" @click="removeBaseline">
          {{ ru ? 'Удалить эталон' : 'Remove baseline' }}
        </button>
        <input
          v-model="author"
          data-test-id="baseline-author"
          maxlength="80"
          class="min-w-0 rounded border border-border p-1"
          :placeholder="ru ? 'Имя автора' : 'Author name'"
        />
        <button
          data-test-id="baseline-save"
          class="rounded border border-border p-1 disabled:opacity-40"
          :disabled="pending || !author.trim()"
          @click="run(true)"
        >
          {{
            saved
              ? ru
                ? 'Обновить эталон'
                : 'Update baseline'
              : ru
                ? 'Зафиксировать эталон'
                : 'Save baseline'
          }}
        </button>
      </template>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
  <Teleport to="body">
    <dialog
      ref="dialog"
      data-test-id="dev-compare"
      class="m-auto h-[90vh] w-[95vw] rounded-xl bg-panel p-0 text-xs text-surface backdrop:bg-black/50"
      @close="clearComparison"
      @keydown.stop
    >
      <div v-if="current && original" class="flex h-full flex-col gap-3 p-4">
        <header class="flex items-center gap-3">
          <strong
            >{{ ru ? 'Сравнение версий' : 'Version comparison' }} · {{ changes.length }}</strong
          >
          <span v-if="stale">{{
            ru ? 'Макет изменён. Откройте сравнение заново.' : 'Design changed. Reopen comparison.'
          }}</span>
          <label
            ><input v-model="overlap" type="checkbox" data-test-id="compare-overlay" />
            {{ ru ? 'Наложение' : 'Overlay' }}</label
          >
          <input
            v-if="overlap"
            v-model.number="blend"
            type="range"
            :aria-label="ru ? 'Доля текущей версии' : 'Current opacity'"
          />
          <button class="ms-auto" @click="enlarge(0.8)">−</button>
          <button data-test-id="compare-reset" @click="reset">{{ Math.round(zoom * 100) }}%</button>
          <button data-test-id="compare-plus" @click="enlarge(1.25)">+</button>
          <button class="rounded border border-border px-2 py-1" @click="dialog?.close()">
            {{ ru ? 'Закрыть' : 'Close' }}
          </button>
        </header>
        <div class="grid min-h-0 flex-1 gap-3" :class="overlap ? 'grid-cols-1' : 'grid-cols-2'">
          <div
            v-for="(version, i) in views"
            :key="i"
            :style="viewports[i].style"
            class="flex min-h-0 flex-col gap-2"
          >
            <strong :class="{ invisible: overlap }"
              >{{
                i ? (ru ? 'Текущая версия' : 'Current') : title || (ru ? 'Эталон' : 'Baseline')
              }}
              · {{ version.layers[0].name }}</strong
            >
            <VersionViewport
              :viewBox="viewports[i].box"
              tabindex="0"
              :aria-label="version.layers[0].name"
              @keydown="navigate"
              class="min-h-0 w-full flex-1 cursor-grab touch-none rounded-lg bg-black/10 active:cursor-grabbing"
              @wheel.prevent="enlarge($event.deltaY > 0 ? 0.9 : 1.1)"
              @pointerdown="startPan"
              @pointerup="endPan"
              @pointercancel="endPan"
              @lostpointercapture="endPan"
              @pointermove="pan"
            >
              <image
                :href="version.image"
                :width="version.layers[0].width"
                :height="version.layers[0].height"
                preserveAspectRatio="none"
              />
              <template v-for="(c, j) in filtered" :key="j">
                <rect
                  v-for="l in (i ? [c.after] : [c.before]).filter((l) => !!l)"
                  :key="l.key"
                  :x="l.x"
                  :y="l.y"
                  :width="l.width"
                  :height="l.height"
                  vector-effect="non-scaling-stroke"
                  :stroke-width="active === l.key ? 4 : 2"
                  :stroke="
                    c.kind === 'removed' ? '#ef4444' : c.kind === 'added' ? '#10b981' : '#a855f7'
                  "
                  :fill="active === l.key ? '#a855f730' : 'none'"
                />
              </template>
            </VersionViewport>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <select v-model="filter" class="rounded border border-border bg-panel p-1">
            <option value="">{{ ru ? 'Все изменения' : 'All changes' }}</option>
            <option v-for="(name, key) in kinds" :key="key" :value="key">
              {{ name[ru ? 0 : 1] }}
            </option>
          </select>
          <span>{{
            ru
              ? 'Колесо или ± — масштаб, стрелки — сдвиг, 0 — сброс'
              : 'Wheel or ± to zoom, arrows to pan, 0 to reset'
          }}</span>
        </div>
        <div class="max-h-[22vh] overflow-auto">
          <p v-if="!changes.length">
            {{ ru ? 'Изменений проверяемых свойств нет' : 'No tracked property changes' }}
          </p>
          <div
            v-for="(c, i) in filtered"
            :key="i"
            class="flex items-center gap-2 border-t border-border py-1"
          >
            <button
              class="min-w-0 flex-1 break-words text-start"
              @click="active = c.after?.key ?? c.before?.key ?? ''"
            >
              {{ kinds[c.kind][ru ? 0 : 1] }} · {{ c.after?.name ?? c.before?.name }}
              <span class="text-muted">{{ c.details.join(' · ') }}</span>
            </button>
            <button v-if="c.after && !stale" class="text-accent" @click="go(c.after.id)">
              {{ ru ? 'К слою' : 'Go to layer' }} ↗
            </button>
          </div>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
