<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { sceneFor } from '@/app/editor/handoff/playback'
import { requireNode } from '@/app/editor/handoff/require-node'
import {
  recipe,
  storedRecipe,
  type Recipe,
  paintBatch,
  paintKind,
  retouch,
  sameMaterial,
  validatedPreset
} from '@/app/editor/handoff/retouch'
import { png } from '@/app/editor/handoff/versions'
import { focusNodes } from '@/app/editor/selection/focus'

import AuroraPaint from './AuroraPaint.vue'
import BranchEditor from './BranchEditor.vue'
import GeneratePlan from './GeneratePlan.vue'
import HealPhoto from './HealPhoto.vue'
const {
  id: inputId,
  ru,
  single = false
} = defineProps<{ id: string; ru: boolean; single?: boolean }>()
const store = useEditorStore()
const kind = useSceneComputed(() => paintKind(store.graph, store.state.currentPageId, inputId))
const knobs = ref({ exposure: 0, contrast: 0, saturation: 0 })
const steps = ref<Recipe['steps']>([])
const transfer = ref('')
function move(index: number) {
  if (index < 1 || index >= steps.value.length) return
  const [item] = steps.value.splice(index, 1)
  steps.value.splice(index - 1, 0, item)
}
function loadRecipe() {
  try {
    const data = recipe(transfer.value)
    knobs.value = data.base
    steps.value = data.steps
    error.value = false
  } catch {
    error.value = true
  }
}
const color = ref('#2244ee')
const end = ref('#ffffff')
const gradient = ref(false)
const targets = ref<string[]>([])
watch(
  () => inputId,
  () => {
    gradient.value = false
    resetControls()
    invalidate()
  }
)
function resetControls() {
  const node = store.graph.getNode(inputId)
  const saved = node && storedRecipe(node)
  steps.value = saved?.steps ?? []
  transfer.value = ''
  if (saved) {
    knobs.value = saved.base
    return
  }
  const fill = node?.fills[0]
  if (!fill) return
  const f = fill.filters
  knobs.value = {
    exposure: f?.exposure ?? 0,
    contrast: f?.contrast ?? 0,
    saturation: f?.saturation ?? 0
  }
  if (fill.type === 'SOLID') {
    const { r, g, b } = fill.color
    color.value =
      '#' +
      [r, g, b]
        .map((c) =>
          Math.round(Math.min(1, Math.max(0, c)) * 255)
            .toString(16)
            .padStart(2, '0')
        )
        .join('')
  }
}
watch(() => store.state.sceneVersion, resetControls, { immediate: true })
const changes = computed(() =>
  JSON.stringify(
    kind.value === 'photo'
      ? { base: knobs.value, steps: steps.value }
      : { hex: color.value, end: gradient.value ? end.value : undefined }
  )
)
const example = computed(() =>
  kind.value === 'photo'
    ? '{"exposure":0.1,"contrast":0,"saturation":-0.2}'
    : JSON.stringify({ hex: '#2244ee', end: gradient.value ? '#ffffff' : undefined })
)
const error = ref(false),
  image = ref(''),
  busy = ref(false),
  noMatch = ref(false)
let generation = 0
function invalidate() {
  generation++
  image.value = ''
  targets.value = []
  noMatch.value = false
}
watch([changes, () => store.state.sceneVersion], invalidate, { flush: 'sync' })
onBeforeUnmount(invalidate)
function adopt(json: string) {
  const data = JSON.parse(validatedPreset(json))
  if (kind.value === 'photo' && 'exposure' in data) {
    knobs.value = data
    steps.value = []
  } else if (kind.value === 'color' && 'hex' in data) {
    color.value = data.hex
    gradient.value = Boolean(data.end)
    end.value = data.end ?? '#ffffff'
  } else error.value = true
}
function find() {
  const ids = sameMaterial(store.graph, store.state.currentPageId, inputId)
  noMatch.value = !ids.length
  if (ids.length) focusNodes(store, ids)
}
function update() {
  if (
    !resolveEditorProfile(store.state).edits ||
    store.state.selectedIds.size !== 1 ||
    !store.state.selectedIds.has(inputId)
  )
    throw new Error('Unable to complete Paint Assistant operation')
  return retouch(store.graph, store.state.currentPageId, inputId, changes.value)
}
async function preview() {
  busy.value = true
  invalidate()
  const expected = generation
  error.value = false
  try {
    const patch = update()
    const page = store.state.currentPageId
    const scene = sceneFor(store.graph, page)
    scene.updateNode(inputId, patch)
    const n = requireNode(scene, inputId)
    const data = await store.renderExportImage(
      [n.id],
      Math.min(1, 960 / Math.max(n.width, n.height)),
      'PNG',
      page,
      { scene, useAbsoluteBounds: true }
    )
    if (!data) throw new Error('Unable to complete Paint Assistant operation')
    const result = await png(data)
    if (generation === expected) {
      targets.value = single
        ? []
        : paintBatch(store.graph, page, inputId, changes.value).map((i) => i.id)
      image.value = result
    }
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
function applyMany() {
  if (!image.value) return
  try {
    update()
    const batch = paintBatch(store.graph, store.state.currentPageId, inputId, changes.value)
    if (JSON.stringify(targets.value) !== JSON.stringify(batch.map((i) => i.id)))
      throw new Error('Selection changed')
    store.undo.runBatch('Adjust matching paints', () => {
      for (const { id, patch } of batch) store.updateNodeWithUndo(id, patch)
    })
    invalidate()
  } catch {
    error.value = true
  }
}
function apply() {
  if (!image.value) return
  try {
    store.updateNodeWithUndo(inputId, update(), 'Adjust paint')
    invalidate()
  } catch {
    error.value = true
  }
}
</script>
<template>
  <details v-if="kind" data-test-id="paint-assistant">
    <summary>{{ ru ? 'Материал и коррекция' : 'Paint adjustments' }}</summary>
    <fieldset class="grid gap-2" :disabled="busy">
      <button v-if="!single" @click="find">
        {{ ru ? 'Выбрать совпадения на странице (до 50)' : 'Select matches on page (up to 50)' }}
      </button>
      <small v-if="noMatch">{{ ru ? 'Совпадений нет' : 'No matches' }}</small>
      <label v-if="kind === 'color'"
        ><input type="checkbox" v-model="gradient" />
        {{ ru ? 'Линейный градиент' : 'Linear gradient' }}</label
      >
      <input
        v-if="kind === 'color' && gradient"
        type="color"
        v-model="end"
        :aria-label="ru ? 'Конечный цвет' : 'End color'"
      />
      <AuroraPaint v-if="kind === 'color'" :id="inputId" :ru="ru" />
      <GeneratePlan
        kind="paint"
        :ru="ru"
        :example="example"
        :validate="validatedPreset"
        @apply="adopt"
      />
      <template v-if="kind === 'photo'">
        <BranchEditor :id="inputId" :ru="ru" />
        <HealPhoto :id="inputId" :ru="ru" />
        <label v-for="key in ['exposure', 'contrast', 'saturation'] as const" :key="key"
          >{{
            ru
              ? { exposure: 'Экспозиция', contrast: 'Контраст', saturation: 'Насыщенность' }[key]
              : key
          }}
          <input type="range" v-model.number="knobs[key]" min="-1" max="1" step="0.05" />
          {{ knobs[key] }}</label
        >

        <details>
          <summary>
            {{ ru ? 'Цепочка коррекций' : 'Adjustment steps' }} ({{ steps.length }}/20)
          </summary>
          <div
            v-for="(step, index) in steps"
            :key="index"
            class="grid gap-1 border-b border-border py-2"
          >
            <label
              ><input v-model="step.enabled" type="checkbox" /> {{ ru ? 'Шаг' : 'Step' }}
              {{ index + 1 }}</label
            >
            <select v-model="step.channel" :aria-label="ru ? 'Канал' : 'Channel'">
              <option value="exposure">{{ ru ? 'Экспозиция' : 'Exposure' }}</option>
              <option value="contrast">{{ ru ? 'Контраст' : 'Contrast' }}</option>
              <option value="saturation">{{ ru ? 'Насыщенность' : 'Saturation' }}</option>
            </select>
            <label
              >{{ step.amount
              }}<input
                type="range"
                v-model.number="step.amount"
                min="-1"
                max="1"
                step="0.05"
                :aria-label="ru ? 'Изменение' : 'Adjustment'"
            /></label>
            <div>
              <button :disabled="!index" @click="move(index)">{{ ru ? 'Выше' : 'Move up' }}</button>
              · <button @click="steps.splice(index, 1)">{{ ru ? 'Удалить' : 'Remove' }}</button>
            </div>
          </div>
          <button
            :disabled="steps.length >= 20"
            @click="steps.push({ channel: 'exposure', amount: 0, enabled: true })"
          >
            {{ ru ? 'Добавить шаг' : 'Add step' }}
          </button>
          <div>
            <button @click="transfer = changes">
              {{ ru ? 'Получить JSON' : 'Export settings' }}
            </button>
          </div>
          <textarea
            v-model="transfer"
            maxlength="4096"
            class="w-full"
            :aria-label="ru ? 'Настройки JSON' : 'Recipe JSON'"
          />
          <button :disabled="!transfer" @click="loadRecipe">
            {{ ru ? 'Загрузить настройки' : 'Import settings' }}
          </button>
        </details>
      </template>
      <input v-else v-model="color" type="color" :aria-label="ru ? 'Заливка' : 'Fill'" />
      <button @click="preview">{{ ru ? 'Показать результат' : 'Preview paint' }}</button>
      <img v-if="image" :src="image" alt="" class="w-full" />
      <button :disabled="!image" @click="apply">{{ ru ? 'Применить' : 'Apply paint' }}</button>
      <button v-if="!single && image && targets.length > 1" @click="applyMany">
        {{ ru ? 'Применить к совпадениям на странице' : 'Apply to matching paints on this page' }}
        ({{ targets.length }})
      </button>
      <p v-if="error" role="alert">
        {{ ru ? 'Проверьте заливку и выделение' : 'Check paint and selection' }}
      </p>
    </fieldset>
  </details>
</template>
