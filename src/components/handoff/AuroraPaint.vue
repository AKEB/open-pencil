<script setup lang="ts">
import { ref, onScopeDispose, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { shaderFramePixels } from '@open-pencil/scene-graph/shaders'
import { createShaderRasterizer } from '@open-pencil/vue/canvas/surface'

import { useEditorStore } from '@/app/editor/active-store'
import {
  auroraPreset,
  auroraExample,
  validateAurora,
  applyAurora
} from '@/app/editor/handoff/aurora'
import { paintKind } from '@/app/editor/handoff/retouch'

import GeneratePlan from './GeneratePlan.vue'

const { id, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const draft = ref(auroraExample)
const failed = ref(false)
const busy = ref(false)
const image = ref('')
let bytes: Uint8Array | null = null
let version = 0
function discard() {
  version++
  if (image.value) URL.revokeObjectURL(image.value)
  image.value = ''
  bytes = null
  failed.value = false
}
watch([draft, () => store.state.sceneVersion, () => id], discard, { flush: 'sync' })
onScopeDispose(discard)
function target() {
  const node = store.graph.getNode(id)
  if (
    !node ||
    !resolveEditorProfile(store.state).edits ||
    !store.state.selectedIds.has(id) ||
    store.state.selectedIds.size !== 1 ||
    paintKind(store.graph, store.state.currentPageId, id) !== 'color'
  )
    throw new Error('Select an editable solid layer')
  return node
}
async function preview() {
  discard()
  const request = version
  const renderer = createShaderRasterizer()
  busy.value = true
  try {
    const node = target()
    const frame = await renderer?.render(auroraPreset(draft.value), shaderFramePixels(node))
    if (!frame?.length) throw new Error('Could not draw shader')
    if (version !== request) return
    bytes = frame
    image.value = URL.createObjectURL(
      new Blob([frame.slice()], { type: frame[0] === 137 ? 'image/png' : 'image/jpeg' })
    )
  } catch {
    if (version === request) failed.value = true
  } finally {
    renderer?.destroy?.()
    busy.value = false
  }
}
function apply() {
  if (!bytes || !image.value) return
  try {
    const node = target()
    const { patch, id: hash } = applyAurora(node, draft.value)
    store.graph.images.set(hash, bytes)
    store.updateNodeWithUndo(id, patch, 'Apply Aurora')
    discard()
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <details class="grid gap-2" data-test-id="aurora">
    <summary>{{ ru ? 'Шейдер «Сияние»' : 'Aurora shader' }}</summary>
    <small>{{
      ru
        ? 'Три цвета, баланс и волнистость от 0 до 100. Предпросмотр требует WebGPU.'
        : 'Use three colors and set balance and waviness from 0 to 100. Preview requires WebGPU.'
    }}</small>
    <GeneratePlan
      kind="paint"
      :ru="ru"
      :example="auroraExample"
      :validate="validateAurora"
      @apply="draft = $event"
    />
    <textarea
      v-model="draft"
      rows="4"
      class="w-full bg-transparent"
      maxlength="500"
      :aria-label="ru ? 'Параметры сияния' : 'Aurora parameters'"
    />
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Проверьте параметры и доступность WebGPU. Заливка не изменена.'
          : 'Check parameters and WebGPU availability. Fill unchanged.'
      }}
    </p>
    <button :disabled="busy" @click="preview">
      {{ ru ? 'Посмотреть шейдер' : 'Preview shader' }}
    </button>
    <img
      v-if="image"
      :src="image"
      class="max-h-48 max-w-full"
      :alt="ru ? 'Образец' : 'Shader frame'"
    />
    <button v-if="image" @click="apply">{{ ru ? 'Применить шейдер' : 'Apply shader' }}</button>
  </details>
</template>
