<script setup lang="ts">
import { shallowRef, ref, onBeforeUnmount, watch } from 'vue'

import { localOnly } from '@/app/ai/models/local-policy'
import { useEditorStore } from '@/app/editor/active-store'
import { modelInput, type Selection } from '@/app/editor/handoff/model-material'
import { planAnswer, planPrompt } from '@/app/editor/handoff/plan-prompt'
import { captureScreen, reviewPlan } from '@/app/editor/handoff/plan-review'

import ModelMaterials from './ModelMaterials.vue'
import SavedTemplates from './SavedTemplates.vue'
const {
  kind: inputKind,
  ru,
  example: inputExample,
  material,
  checkLibrary,
  validate: inputValidate
} = defineProps<{
  kind: 'workshop' | 'widget' | 'motion' | 'form' | 'paint'
  ru: boolean
  example: string
  material?: string
  checkLibrary?: (signal: AbortSignal) => Promise<void>
  validate: (json: string) => string
}>()
const emit = defineEmits<{ apply: [json: string]; fresh: [] }>()
const input = ref(''),
  result = ref(''),
  error = ref(false),
  pending = ref(false)
const store = useEditorStore()
const allowMedia = localOnly && import.meta.env.VITE_MGLABS_AI_ALLOW_MEDIA === 'on'
const files = shallowRef<Selection>({})
const generation = ref(0)
watch(files, () => {
  structure.value = null
  result.value = ''
  error.value = false
})
const screen = ref('')
const structure = ref<string | null>(null)
watch([() => inputExample, () => material], () => {
  discard()
  controller?.abort()
})
function prepare() {
  error.value = false
  result.value = ''
  try {
    structure.value = reviewPlan(inputExample, inputValidate)
  } catch {
    error.value = true
  }
}
const snapshot = () =>
  captureScreen(store.graph, store.state.currentPageId, store.state.selectedIds)
function attach() {
  structure.value = null
  result.value = ''
  error.value = false
  try {
    screen.value = snapshot()
  } catch {
    screen.value = ''
    error.value = true
  }
}
const libraryChanged = ref(false)
async function verifyLibrary(signal: AbortSignal) {
  libraryChanged.value = false
  try {
    await checkLibrary?.(signal)
    signal.throwIfAborted()
  } catch (error) {
    if (!signal.aborted) libraryChanged.value = true
    throw error
  }
}
function discard() {
  controller?.abort()
  libraryChanged.value = false
  generation.value++
  files.value = {}
  structure.value = null
  result.value = ''
  screen.value = ''
  error.value = false
}
let controller: AbortController | undefined
onBeforeUnmount(() => controller?.abort())
async function run() {
  if (!localOnly || typeof files.value === 'string' || pending.value || !input.value.trim()) return
  result.value = ''
  pending.value = true
  error.value = false
  const job = new AbortController()
  controller = job
  try {
    await verifyLibrary(job.signal)
    const approved = screen.value
    const example =
      inputKind === 'form' ? reviewPlan(structure.value ?? '', inputValidate) : inputExample
    const request = planPrompt(inputKind, example, input.value, approved, material)
    if (approved && snapshot() !== approved) throw new Error('Screen changed')
    const { askModel } = await import('@/app/ai/models/ask')
    const { createAIModelRuntime } = await import('@/app/ai/models/runtime')
    const runtime = await createAIModelRuntime('design')
    if (runtime?.kind !== 'direct') throw new Error('Unable to complete Generate Plan operation')
    job.signal.throwIfAborted()
    if (approved && snapshot() !== approved) throw new Error('Screen changed')
    const materials = modelInput(
      files.value,
      allowMedia,
      runtime.role.profile.capabilities.includes('vision')
    )
    const answer = await askModel(runtime, {
      text: request + materials.source,
      images: materials.images,
      signal: job.signal,
      thinking: 'off',
      maxOutputTokens: 2000
    })
    job.signal.throwIfAborted()
    if (approved && snapshot() !== approved) throw new Error('Screen changed')
    await verifyLibrary(job.signal)
    result.value = reviewPlan(planAnswer(answer), inputValidate)
    structure.value = null
  } catch {
    error.value = !job.signal.aborted
  } finally {
    pending.value = false
  }
}
function loadInstruction(value: string) {
  discard()
  emit('fresh')
  input.value = value
}
async function acceptResult() {
  if (pending.value) return
  const job = new AbortController()
  controller = job
  pending.value = true
  try {
    await verifyLibrary(job.signal)
    if (screen.value && snapshot() !== screen.value) throw new Error('Screen changed')
    emit('apply', reviewPlan(result.value, inputValidate))
    discard()
  } catch {
    error.value = !job.signal.aborted
  } finally {
    pending.value = false
  }
}
</script>
<template>
  <div v-if="localOnly" class="grid gap-1">
    <SavedTemplates
      v-if="!pending"
      :kind="inputKind === 'form' ? 'formPrompt' : inputKind"
      :ru="ru"
      :content="input"
      @load="loadInstruction"
    />
    <ModelMaterials
      v-if="allowMedia && inputKind === 'form'"
      :key="generation"
      v-model="files"
      :ru="ru"
      :disabled="pending"
    />
    <textarea
      v-model="input"
      :disabled="pending"
      :placeholder="ru ? 'Задача локальной модели' : 'Local model request'"
      maxlength="500"
      class="w-full bg-transparent"
      @input="result = ''"
    />
    <template v-if="!pending && inputKind === 'form'">
      <button type="button" @click="attach">
        {{ ru ? 'Просмотреть выделенный экран' : 'Preview selected screen' }}
      </button>
      <template v-if="screen">
        <small>{{
          ru
            ? 'Эти данные будут добавлены в запрос локальной модели'
            : 'This data will be included in the local model request'
        }}</small>
        <pre class="max-h-40 overflow-auto whitespace-pre-wrap break-all">{{ screen }}</pre>
        <button type="button" @click="discard">{{ ru ? 'Убрать экран' : 'Remove screen' }}</button>
      </template>
    </template>
    <template v-if="!pending && inputKind === 'form'">
      <button
        v-if="structure === null"
        type="button"
        :disabled="!input.trim() || typeof files === 'string'"
        @click="prepare"
      >
        {{ ru ? 'Проверить структуру до генерации' : 'Review structure before generation' }}
      </button>
      <template v-else>
        <small>{{
          ru
            ? 'Проверьте пример структуры. Запрос, пример и выбранный экран будут переданы только после подтверждения.'
            : 'Review the example. Only confirmation sends the request, example and any selected screen.'
        }}</small>
        <pre v-if="material" class="max-h-32 overflow-auto whitespace-pre-wrap break-all">{{
          material
        }}</pre>
        <textarea
          v-model="structure"
          :aria-label="ru ? 'Структура формы' : 'Form structure'"
          maxlength="4096"
          rows="5"
          class="w-full bg-transparent"
        />
        <button type="button" @click="discard">
          {{ ru ? 'Отменить генерацию' : 'Cancel generation' }}
        </button>
        <button type="button" :disabled="!input.trim() || !structure.trim()" @click="run">
          {{ ru ? 'Подтвердить и создать план' : 'Confirm and generate plan' }}
        </button>
      </template>
    </template>
    <button v-else-if="!pending" :disabled="!input.trim()" @click="run">
      {{ ru ? 'Создать план' : 'Generate plan' }}
    </button>
    <button v-else @click="controller?.abort()">{{ ru ? 'Отменить' : 'Cancel' }}</button>
    <p v-if="libraryChanged" role="alert">
      {{
        ru
          ? 'Пакет изменён или недоступен. Сверьте версию и импортируйте утверждённый пакет.'
          : 'Library changed or unavailable. Check the version and import the approved kit.'
      }}
    </p>
    <p v-else-if="error" role="alert">
      {{ ru ? 'Проверьте модель и формат ответа' : 'Check model and response format' }}
    </p>
    <template v-if="result">
      <textarea
        v-model="result"
        :aria-label="ru ? 'Изменить план' : 'Edit generated plan'"
        rows="6"
        maxlength="32000"
        class="w-full bg-transparent"
      />
      <button type="button" @click="discard">{{ ru ? 'Отменить план' : 'Discard plan' }}</button>
      <button :disabled="pending" @click="acceptResult">
        {{ ru ? 'Заменить черновик' : 'Replace draft' }}
      </button>
    </template>
  </div>
</template>
