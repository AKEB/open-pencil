<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { resolveEditorProfile, handoffProfile } from '@open-pencil/core'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { devices, saveDevice } from '@/app/editor/handoff/device-preview'
import { cardPNG } from '@/app/editor/handoff/project-pixels'
import {
  cardHTML,
  cardStyle,
  defaultPose,
  projection,
  saveProjection
} from '@/app/editor/handoff/projection'
import { requireNode } from '@/app/editor/handoff/require-node'
import { handoff } from '@/app/editor/handoff/rollout'
import {
  previewHit,
  previewLayout,
  previewTargets,
  previewTarget
} from '@/app/editor/handoff/sandbox'
import { png } from '@/app/editor/handoff/versions'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'
const { id: inputId, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const items = useSceneComputed(() => previewTargets(store.graph, inputId))
const isGroup = useSceneComputed(() => store.graph.getNode(inputId)?.type === 'GROUP')
const bindings = ref<Partial<Record<number, string>>>({})
watch(
  [() => inputId, () => store.graph],
  () => {
    bindings.value = {}
  },
  { flush: 'sync' }
)
const width = ref(320)
const choice = useSceneComputed(() =>
  previewTarget(store.graph, inputId, width.value, bindings.value)
)
const target = computed({
  get: () => choice.value ?? '',
  set: (value: string) => {
    bindings.value[width.value] = value
  }
})
const busy = ref(false),
  image = ref(''),
  failed = ref(false)
const textScale = ref(1)
const viewport = ref('auto')
const deviceWidth = ref(320),
  deviceHeight = ref(640)
const settings = useSceneComputed(() => {
  const node = store.graph.getNode(inputId)
  return node ? JSON.stringify(devices(node)) : ''
})
watch(
  [width, settings, () => inputId, () => store.graph],
  () => {
    const node = store.graph.getNode(inputId)
    const spec = node && devices(node).find((d) => d.slot === width.value)
    deviceWidth.value = spec?.width ?? width.value
    deviceHeight.value =
      spec?.height ?? ({ 320: 640, 768: 1024, 1440: 900 } as Record<number, number>)[width.value]
    bindings.value[width.value] = spec?.target ?? inputId
    textScale.value = spec?.textScale ?? 1
    viewport.value = spec?.viewport ?? 'auto'
  },
  { immediate: true, flush: 'sync' }
)
function persist() {
  const n = store.graph.getNode(inputId)
  try {
    if (!editable.value || !n || n.locked || !target.value) throw new Error('Not allowed')
    const entry = saveDevice(n, {
      slot: width.value,
      target: target.value,
      width: deviceWidth.value,
      height: deviceHeight.value,
      textScale: textScale.value,
      viewport: viewport.value
    }).at(-1)
    if (!entry) throw new Error('No settings')
    store.writeHandoff([{ id: inputId, key: 'devicePreviews', value: entry.value }])
    failed.value = false
  } catch {
    failed.value = true
  }
}
async function flatten(place: boolean) {
  if (!handoff.assets || !image.value || busy.value) return
  const request = revision
  busy.value = true
  try {
    const bytes = await cardPNG(image.value, pose.value)
    if (request !== revision || !handoff.assets) return
    if (!place) {
      downloadBlob(bytes, 'perspective.png', 'image/png')
      return
    }
    const node = store.graph.getNode(inputId)
    const profile = handoffProfile(store.state)
    if (
      !editable.value ||
      !node ||
      node.locked ||
      !profile.annotate ||
      !store.state.selectedIds.has(node.id)
    )
      throw new Error('Changed')
    const box = getAxisAlignedWorldBounds(node, store.graph)
    if (profile.inspecting) store.leaveCanvasView()
    if (!resolveEditorProfile(store.state).edits) throw new Error('Locked')
    const ok = await store.placeImageFiles(
      [new File([Uint8Array.from(bytes)], 'Perspective.png', { type: 'image/png' })],
      box.x + box.width * 1.5 + 32,
      box.y + box.height / 2
    )
    if (!ok) throw new Error('Cannot insert')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
const hit = ref('')
const pose = ref(defaultPose())
const stored = useSceneComputed(() => {
  const node = store.graph.getNode(target.value)
  return node ? JSON.stringify(projection(node)) : ''
})
watch(
  [stored, target],
  () => {
    const node = store.graph.getNode(target.value)
    pose.value = node ? projection(node) : defaultPose()
  },
  { immediate: true }
)
const editable = useSceneComputed(
  () =>
    handoff.edit &&
    handoffProfile(store.state).annotate &&
    store.graph.getNode(target.value)?.locked === false
)
function save() {
  const node = store.graph.getNode(target.value)
  if (!node || !editable.value) return
  const entry = saveProjection(node, pose.value).at(-1)
  if (entry) store.writeHandoff([{ id: node.id, key: 'projection', value: entry.value }])
}
function download() {
  if (handoff.assets && image.value)
    downloadBlob(
      new TextEncoder().encode(cardHTML(image.value, pose.value)),
      'card.html',
      'text/html'
    )
}
const regions = ref<{ id: string; name: string; x: number; y: number; w: number; h: number }[]>([])
let pick: ((u: number, v: number) => string) | undefined
function point(event: MouseEvent) {
  const img = event.target
  if (!(img instanceof HTMLImageElement)) return
  hit.value = pick?.(event.offsetX / img.clientWidth, event.offsetY / img.clientHeight) ?? ''
}
const selectedName = useSceneComputed(() => store.graph.getNode(hit.value)?.name)
function selectOriginal() {
  if (hit.value && store.graph.getNode(hit.value)) void focusNodesOnTheirPage(store, [hit.value])
}
let revision = 0
watch(
  [
    width,
    deviceWidth,
    deviceHeight,
    textScale,
    viewport,
    target,
    () => store.state.sceneVersion,
    () => store.graph
  ],
  () => {
    revision++
    pick = undefined
    regions.value = []
    hit.value = ''
    image.value = ''
    failed.value = false
  },
  { flush: 'sync' }
)
async function render() {
  const request = revision
  busy.value = true
  failed.value = false
  image.value = ''
  try {
    const { scene, page } = previewLayout(store.graph, inputId, target.value, deviceWidth.value, {
      textScale: textScale.value,
      height: viewport.value === 'auto' ? undefined : deviceHeight.value,
      rotate: viewport.value === 'swap'
    })
    const height = requireNode(scene, target.value).height
    // The preview applies its own live CSS projection on top of this isolated copy.
    const previewNode = requireNode(scene, target.value)
    scene.updateNode(previewNode.id, {
      pluginData: previewNode.pluginData.filter(
        (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'projection'
      )
    })
    const data = await store.renderExportImage(
      [target.value],
      Math.min(1, 1440 / Math.max(requireNode(scene, target.value).width, height)),
      'PNG',
      page,
      { scene, useAbsoluteBounds: true }
    )
    if (!data) throw new Error('Unable to complete Responsive Preview operation')
    const url = await png(data)
    if (request !== revision) return
    const bounds = getAxisAlignedWorldBounds(requireNode(scene, target.value), scene)
    const root = target.value
    pick = (u, v) => previewHit(scene, root, bounds, u, v)?.id ?? ''
    regions.value = scene
      .getChildren(target.value)
      .filter((n) => n.visible && !n.locked && !n.isMask)
      .slice(0, 100)
      .map((n) => {
        const r = getAxisAlignedWorldBounds(n, scene)
        return {
          id: n.id,
          name: n.name,
          x: (100 * (r.x - bounds.x)) / bounds.width,
          y: (100 * (r.y - bounds.y)) / bounds.height,
          w: (100 * r.width) / bounds.width,
          h: (100 * r.height) / bounds.height
        }
      })
    image.value = url
  } catch {
    if (request === revision) failed.value = true
  } finally {
    busy.value = false
  }
}
function resetRotation() {
  pose.value = defaultPose()
  hit.value = ''
}
</script>
<template>
  <details v-if="items.length" data-test-id="layout-preview">
    <summary v-if="isGroup">{{ ru ? 'Перспектива группы' : 'Group perspective' }}</summary>
    <summary v-else>{{ ru ? 'Проверить ширину' : 'Preview width' }}</summary>
    <div class="grid gap-2 py-2">
      <template v-if="!isGroup">
        <label v-if="items.length > 1 || !target"
          >{{ ru ? 'Вариант для ширины' : 'Variant for width' }} {{ width }} px
          <select v-model="target" class="w-full bg-transparent">
            <option v-if="!target" disabled value="">
              {{ ru ? 'Выберите вариант заново' : 'Choose a new variant' }}
            </option>
            <option v-for="item in items" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select></label
        >
        <select v-model="width" class="bg-transparent" :aria-label="ru ? 'Ширина' : 'Width'">
          <option v-for="w in [320, 768, 1440]" :key="w" :value="w">{{ w }} px</option>
        </select>
        <label
          >{{ ru ? 'Размер текста' : 'Text scale' }}
          <select v-model.number="textScale" class="bg-transparent">
            <option v-for="v in [1, 1.25, 1.5, 2]" :key="v" :value="v">{{ v * 100 }}%</option>
          </select></label
        >
        <label
          >{{ ru ? 'Экран' : 'Viewport' }}
          <select v-model="viewport" class="bg-transparent">
            <option value="auto">{{ ru ? 'По макету' : 'Design height' }}</option>
            <option value="device">{{ deviceWidth }} × {{ deviceHeight }}</option>
            <option value="swap">{{ deviceHeight }} × {{ deviceWidth }}</option>
          </select></label
        >
        <label
          >{{ ru ? 'Ширина экрана' : 'Device width'
          }}<AppNumberInput v-model="deviceWidth" class="w-full" min="1" max="4096"
        /></label>
        <label
          >{{ ru ? 'Высота экрана' : 'Device height'
          }}<AppNumberInput v-model="deviceHeight" class="w-full" min="1" max="4096"
        /></label>
        <button v-if="editable" :disabled="busy || !target" @click="persist">
          {{ ru ? 'Сохранить этот размер' : 'Save device size' }}
        </button>
      </template>
      <button :disabled="busy || !target" @click="render">
        {{ ru ? 'Показать без сохранения' : 'Preview without saving' }}
      </button>
      <template v-if="image">
        <label v-for="axis in ['y', 'x', 'z'] as const" :key="axis"
          >{{ ru ? 'Поворот' : 'Rotate' }} {{ axis.toUpperCase() }} · {{ pose[axis] }}°<input
            type="range"
            class="w-full"
            :min="axis === 'z' ? -180 : -70"
            :max="axis === 'z' ? 180 : 70"
            v-model.number="pose[axis]"
        /></label>
        <label v-for="key in ['pivotX', 'pivotY'] as const" :key="key"
          >{{ ru ? 'Ось' : 'Pivot' }} {{ key.slice(-1) }} · {{ pose[key] }}%<input
            type="range"
            class="w-full"
            min="0"
            max="100"
            v-model.number="pose[key]"
        /></label>
        <label
          >{{ ru ? 'Глубина' : 'Depth' }} · {{ pose.depth }}×<input
            type="range"
            class="w-full"
            min="2"
            max="10"
            v-model.number="pose.depth"
        /></label>
        <div class="overflow-hidden py-2" style="container-type: inline-size">
          <div
            class="relative"
            data-test-id="perspective-preview"
            @click="point"
            :style="cardStyle(pose)"
          >
            <img :src="image" :alt="width + ' px'" class="block w-full" />
            <button
              v-for="r in regions"
              :key="r.id"
              :aria-label="r.name"
              class="pointer-events-none absolute focus:ring-1 focus:ring-accent"
              :class="{ 'ring-1 ring-accent': hit === r.id }"
              :style="{ top: r.y + '%', left: r.x + '%', width: r.w + '%', height: r.h + '%' }"
              @click="hit = r.id"
            />
          </div>
        </div>
        <button v-if="hit" @click="selectOriginal">
          {{ ru ? 'К слою' : 'Go to layer' }} · {{ selectedName }}
        </button>
        <small>{{
          ru
            ? 'Холст и растровый экспорт вписывают перспективу в рамку. Редактирование идёт в исходных координатах.'
            : 'Canvas and raster export fit perspective into the frame. Editing uses original coordinates.'
        }}</small>
        <button v-if="editable" @click="save">
          {{ ru ? 'Сохранить перспективу' : 'Save perspective' }}
        </button>
        <button v-if="handoff.assets" @click="download">
          {{ ru ? 'Скачать карточку HTML' : 'Download card HTML' }}
        </button>
        <button v-if="handoff.assets" :disabled="busy" @click="flatten(false)">
          {{ ru ? 'Скачать перспективу PNG' : 'Download perspective PNG' }}
        </button>
        <button v-if="editable && handoff.assets" :disabled="busy" @click="flatten(true)">
          {{ ru ? 'Вставить растровую копию в режиме дизайна' : 'Place raster copy in Design' }}
        </button>
        <button @click="resetRotation">
          {{ ru ? 'Сбросить поворот' : 'Reset rotation' }}
        </button>
      </template>
      <p v-if="failed" role="alert">
        {{ ru ? 'Не удалось отобразить слой' : 'Could not preview layer' }}
      </p>
    </div>
  </details>
</template>
