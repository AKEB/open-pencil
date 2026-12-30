<script setup lang="ts">
import { zipSync } from 'fflate'
import { ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import {
  campaignTemplate,
  campaignFields,
  campaignPreview,
  copySlots,
  photoSlots
} from '@/app/editor/handoff/brand'
import { duplicateCampaign } from '@/app/editor/handoff/campaign-copy'
import { checkSafeArea } from '@/app/editor/handoff/campaign-presets'
import { requireNode } from '@/app/editor/handoff/require-node'
import { paintKind, validatedPreset } from '@/app/editor/handoff/retouch'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import CampaignKits from './CampaignKits.vue'
import GeneratePlan from './GeneratePlan.vue'
import TeamTemplates from './TeamTemplates.vue'
const { id: inputId, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const started = ref(false)
const safeArea = ref<number>(0)
const slots = useSceneComputed(() => (started.value ? copySlots(store.graph, inputId) : []))
const photos = useSceneComputed(() => (started.value ? photoSlots(store.graph, inputId) : []))
const uploads = new Map<string, File>()
const generation = ref(0)
const background = ref('')
const supportsPaint = useSceneComputed(
  () => paintKind(store.graph, store.state.currentPageId, inputId) === 'color'
)
function validatePaint(value: string) {
  const normalized = validatedPreset(value)
  if (!normalized.includes('"hex"')) throw new Error('Expected a colour')
  return normalized
}
watch(
  [() => store.graph, () => inputId],
  () => {
    background.value = ''
    uploads.clear()
    generation.value++
  },
  { flush: 'sync' }
)
watch(photos, (current) => {
  const ids = new Set(current.map((item) => item.id))
  for (const id of uploads.keys()) if (!ids.has(id)) uploads.delete(id)
})
function selectPhoto(id: string, event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) uploads.set(id, file)
  else uploads.delete(id)
}
const changes = ref<Record<string, string>>({})
const busy = ref(false),
  failed = ref(false)
watch(
  slots,
  () => {
    changes.value = Object.fromEntries(slots.value.map((s) => [s.id, s.text]))
  },
  { immediate: true }
)
const template = useSceneComputed(() =>
  started.value ? campaignTemplate(store.graph, inputId, changes.value) : ''
)
function loadTeam(payload: string) {
  try {
    changes.value = campaignFields(store.graph, inputId, payload)
    failed.value = false
  } catch {
    failed.value = true
  }
}
const canCopy = useSceneComputed(() => {
  const node = store.graph.getNode(inputId)
  return (
    handoffProfile(store.state).annotate &&
    node?.type === 'FRAME' &&
    !node.locked &&
    node.visible &&
    !node.internalOnly &&
    node.parentId === store.state.currentPageId &&
    store.state.selectedIds.size === 1
  )
})
async function readPhotos(chosen: { id: string; file: File | undefined }[]) {
  const replacements = new Map<string, Uint8Array>()
  let total = 0
  for (const { id, file } of chosen) {
    if (!file) continue
    total += file.size
    if (total > 16 * 1024 * 1024 || file.size > 4 * 1024 * 1024) throw new Error('Image too large')
    replacements.set(id, new Uint8Array(await file.arrayBuffer()))
  }
  return replacements
}
async function exportPack(editable = false) {
  if (busy.value) return
  const graph = store.graph,
    revision = store.state.sceneVersion,
    output: Record<string, Uint8Array> = {}
  const values = { ...changes.value }
  const paint = background.value
  const source = inputId
  const current = () =>
    source === inputId &&
    graph === store.graph &&
    revision === store.state.sceneVersion &&
    store.state.selectedIds.has(source)
  const chosen = photos.value.map((p) => ({ id: p.id, file: uploads.get(p.id) }))
  failed.value = false
  busy.value = true
  try {
    const replacements = await readPhotos(chosen)
    if (!current()) throw new Error('Source changed')
    if (editable) {
      if (!canCopy.value || !store.state.selectedIds.has(inputId) || !store.leaveCanvasView())
        throw new Error('Selection changed')
      try {
        duplicateCampaign(store, inputId, values, replacements, paint)
      } catch (e) {
        store.startInspect()
        throw e
      }
      return
    }
    for (const width of [768, 1440]) {
      const { scene, page } = campaignPreview(graph, source, width, values, replacements, paint)
      if (safeArea.value !== 0) checkSafeArea(scene, inputId, safeArea.value)
      const root = requireNode(scene, inputId)
      if (root.height > 4096 || root.height < 1)
        throw new Error('Unable to complete Campaign Export operation')
      const image = await store.renderExportImage([inputId], 1, 'PNG', page, {
        scene,
        useAbsoluteBounds: true
      })
      if (!image || !current()) throw new Error('Unable to complete Campaign Export operation')
      output['campaign-' + width + '.png'] = image
    }
    downloadBlob(zipSync(output, { level: 0 }), 'campaign.zip', 'application/zip')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details class="p-3" @toggle="started = true">
    <summary>{{ ru ? 'Материалы кампании' : 'Campaign assets' }}</summary>
    <CampaignKits v-if="canCopy" :id="inputId" :ru="ru" />
    <details v-if="canCopy && supportsPaint" :key="inputId">
      <summary>{{ ru ? 'Фон копии и двух PNG' : 'Background for copy and both PNGs' }}</summary>
      <GeneratePlan
        kind="paint"
        :ru="ru"
        example='{"hex":"#142033","end":"#303969"}'
        :validate="validatePaint"
        @apply="background = $event"
      />
      <label
        >{{ ru ? 'Сплошной цвет' : 'Solid colour'
        }}<input
          type="color"
          @input="background = JSON.stringify({ hex: ($event.target as HTMLInputElement).value })"
      /></label>
      <template v-if="background">
        <pre class="whitespace-pre-wrap break-all">{{ background }}</pre>
        <button @click="background = ''">
          {{ ru ? 'Вернуть исходный фон' : 'Reset background' }}
        </button></template
      >
    </details>
    <small v-if="!slots.length && !photos.length">{{
      ru
        ? 'Добавьте простой текст @slot/title или прямоугольник с фотографией @photo/product'
        : 'Add a plain text layer @slot/title or a photo rectangle @photo/product'
    }}</small>
    <TeamTemplates
      v-if="slots.length"
      :ru="ru"
      kind="campaignCopy"
      :content="template"
      @load="loadTeam"
    />
    <label v-for="item in slots" :key="item.id" class="block"
      >{{ item.label
      }}<textarea
        v-model="changes[item.id]"
        :disabled="busy"
        maxlength="500"
        class="w-full border border-border bg-transparent"
      />
    </label>
    <label v-for="item in photos" :key="generation + '/' + item.id" class="block">
      {{ item.label }} · PNG / JPEG · 4 MiB
      <input
        type="file"
        accept="image/png,image/jpeg"
        :disabled="busy"
        @change="selectPhoto(item.id, $event)"
      />
    </label>
    <label v-if="slots.length || photos.length" class="block"
      >{{
        ru
          ? 'Проверять отступ полей при экспорте, px (0 выключено)'
          : 'Check slot margins on export, px (0 off)'
      }}<AppNumberInput v-model="safeArea" min="0" max="200" class="w-full border"
    /></label>
    <button :disabled="busy || (!slots.length && !photos.length)" @click="exportPack()">
      {{ ru ? 'Скачать два PNG' : 'Download two PNGs' }} · 768 / 1440
    </button>
    <button v-if="canCopy" :disabled="busy" @click="exportPack(true)">
      {{ ru ? 'Создать копию и открыть в дизайне' : 'Create copy and open in Design' }}
    </button>
    <p v-if="failed" role="alert">
      {{ ru ? 'Проверьте макет и размер.' : 'Check the design and size.' }}
    </p>
  </details>
</template>
