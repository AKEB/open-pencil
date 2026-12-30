<script setup lang="ts">
import { computed, ref, onBeforeUnmount, watch } from 'vue'

import { handoffProfile, resolveEditorProfile } from '@open-pencil/core'

import { localOnly } from '@/app/ai/models/local-policy'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import {
  collect,
  applyReviewed,
  styleChoices,
  propose,
  reviewDeckTone,
  revise,
  reconcile,
  type Draft,
  type Task
} from '@/app/editor/handoff/assistant'
import {
  arrangeStickies,
  briefPrompt,
  readBrief,
  type TopicGroup
} from '@/app/editor/handoff/facilitator'
import { groupHeadlines } from '@/app/editor/handoff/outline'
import { deckTheme } from '@/app/editor/handoff/palette'
import { planAnswer } from '@/app/editor/handoff/plan-prompt'
import { handoff } from '@/app/editor/handoff/rollout'
import { focusNodes } from '@/app/editor/selection/focus'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import ImportSlides from './ImportSlides.vue'
import PaintAssistant from './PaintAssistant.vue'
import SavedTemplates from './SavedTemplates.vue'
import TeamTemplates from './TeamTemplates.vue'
import WorkshopPlanner from './WorkshopPlanner.vue'
import WriteCopy from './WriteCopy.vue'
defineProps<{ ru: boolean }>()
const store = useEditorStore()
const slideLayer = computed(() => {
  const ids = [...store.state.selectedIds]
  if (ids.length !== 1) return undefined
  void store.state.sceneVersion
  let parent = store.graph.getNode(ids[0])?.parentId
  for (let depth = 0; parent && depth < 128; depth++) {
    const n = store.graph.getNode(parent)
    if (n?.type === 'SLIDE') return ids[0]
    parent = n?.parentId ?? null
  }
  return undefined
})
const task = ref<Task>(handoffProfile(store.state).design ? 'name' : 'slides'),
  instruction = ref(''),
  draft = ref<Draft[]>([]),
  busy = ref(false),
  error = ref(false)
let controller: AbortController | undefined
let rev = -1
const capture = () =>
  collect(store.graph, store.state.currentPageId, store.state.selectedIds, task.value)
function refresh() {
  error.value = false
  try {
    const fresh = capture()
    const kept = new Set(
      fresh
        .filter((f) => draft.value.some((d) => d.id === f.id && d.before === f.before))
        .map((f) => f.id)
    )
    notes.value = Object.fromEntries(Object.entries(notes.value).filter(([id]) => kept.has(id)))
    draft.value = reconcile(fresh, draft.value)
    rev = store.state.sceneVersion
    if (!fresh.length) error.value = true
  } catch {
    draft.value = []
    error.value = true
  }
}
watch(task, () => {
  draft.value = []
  error.value = false
})
onBeforeUnmount(() => controller?.abort())
const theme = ref('')
const palette = computed(() => {
  try {
    return deckTheme(theme.value)
  } catch {
    return null
  }
})
const brand = ref('#2933a6'),
  entrance = ref<'' | 'DISSOLVE' | 'SLIDE_FROM_RIGHT' | 'SLIDE_FROM_BOTTOM'>(''),
  seconds = ref(0.35),
  grouped = ref(false)
const notes = ref<Record<string, string>>({})
watch(task, () => {
  notes.value = {}
  grouped.value = false
})
const briefOrder = ref<string[]>([])
const summary = ref('')
const groups = ref<TopicGroup[]>([])
const topics = ref('')
function clearBrief() {
  groups.value = []
  briefOrder.value = []
  summary.value = ''
}
watch(topics, clearBrief)
watch(draft, clearBrief, { deep: true, flush: 'sync' })
function ordered() {
  if (briefOrder.value.length && !grouped.value) {
    const indices = new Map(briefOrder.value.map((id, index) => [id, index]))
    return [...draft.value].sort((a, b) => (indices.get(a.id) ?? 0) - (indices.get(b.id) ?? 0))
  }
  return grouped.value ? groupHeadlines(draft.value) : draft.value
}
async function exportSlides(native = false) {
  if (!handoff.assets || busy.value) return
  busy.value = true
  error.value = false
  try {
    check()
    const { deck, editableDeck } = await import('@/app/editor/handoff/outline')
    const cards = ordered()
    const options = {
      theme: theme.value,
      accent: brand.value,
      entrance: entrance.value,
      seconds: seconds.value,
      notes: cards.map((d) => notes.value[d.id] ?? '')
    }
    const result = native ? await editableDeck(cards, options) : await deck(cards, options)
    check()
    downloadBlob(
      result,
      native ? 'outline.fig' : 'outline.pptx',
      native
        ? 'application/octet-stream'
        : 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    )
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
function check() {
  if (
    rev !== store.state.sceneVersion ||
    !resolveEditorProfile(store.state).edits ||
    JSON.stringify(capture()) !==
      JSON.stringify(draft.value.map((d) => ({ ...d, after: d.before })))
  )
    throw new Error('Unable to complete Local Assistant operation')
}
const tone = ref('professional')
const protectedTerms = ref('')
const proposals = ref<Draft[]>([])
watch(
  [draft, tone, protectedTerms],
  () => {
    proposals.value = []
  },
  { deep: true, flush: 'sync' }
)
function acceptTone() {
  try {
    check()
    draft.value = proposals.value
  } catch {
    error.value = true
  }
}
async function generate(kind: 'brief' | 'tone' | 'rewrite' = 'rewrite') {
  const brief = kind === 'brief'
  proposals.value = []

  if (!localOnly || busy.value) return
  const job = new AbortController()
  controller = job
  busy.value = true
  error.value = false
  try {
    check()
    const snapshot = () =>
      JSON.stringify([
        draft.value,
        topics.value,
        instruction.value,
        task.value,
        tone.value,
        protectedTerms.value
      ])
    const reviewed = snapshot()
    const { createAIModelRuntime } = await import('@/app/ai/models/runtime')
    const { askModel } = await import('@/app/ai/models/ask')
    const runtime = await createAIModelRuntime('design')
    if (runtime?.kind !== 'direct') throw new Error('Unable to complete Local Assistant operation')
    const verify = () => {
      job.signal.throwIfAborted()
      if (reviewed !== snapshot()) throw new Error('The reviewed input changed')
      check()
    }
    const ask = async (text: string) => {
      verify()
      const answer = await askModel(runtime, { text, signal: job.signal, maxOutputTokens: 3000 })
      verify()
      return planAnswer(answer)
    }
    if (kind === 'tone') {
      const result = await reviewDeckTone(draft.value, tone.value, protectedTerms.value, ask)
      verify()
      proposals.value = result
      return
    }
    const response = await ask(
      brief
        ? briefPrompt(draft.value, instruction.value, topics.value)
        : propose(draft.value, task.value, instruction.value)
    )
    if (brief) {
      const result = readBrief(draft.value, response, notes.value, topics.value)
      notes.value = result.notes
      groups.value = result.groups
      briefOrder.value = result.order
      summary.value = result.summary
      grouped.value = false
      return
    }
    draft.value = reconcile(revise(draft.value, response), draft.value)
  } catch {
    error.value = !job.signal.aborted
  } finally {
    busy.value = false
  }
}
function arrange() {
  try {
    check()
    arrangeStickies(store, groups.value)
    focusNodes(store, briefOrder.value)
    refresh()
  } catch {
    error.value = true
  }
}
const report = ref<{ changed: number; skipped: number }>()
function apply() {
  if (task.value === 'slides') return
  try {
    report.value = applyReviewed(store, draft.value, task.value)
    draft.value = []
  } catch {
    error.value = true
  }
}
</script>
<template>
  <details data-test-id="selection-assistant">
    <summary>{{ ru ? 'Пакетная правка и план слайдов' : 'Batch edits and slide outline' }}</summary>
    <p v-if="report" role="status">
      {{ ru ? 'Изменено' : 'Changed' }} {{ report.changed }} ·
      {{ ru ? 'Пропущено из-за изменений' : 'Skipped after changes' }} {{ report.skipped }}
    </p>
    <fieldset class="grid gap-2" :disabled="busy">
      <PaintAssistant v-if="slideLayer" :id="slideLayer" :ru="ru" single />
      <WriteCopy v-if="localOnly" :ru="ru" />
      <ImportSlides v-if="handoff.assets && !slideLayer" :ru="ru" />
      <WorkshopPlanner v-if="handoff.assets" :ru="ru" />
      <select v-model="task" :aria-label="ru ? 'Задача' : 'Task'">
        <option value="name">{{ ru ? 'Названия' : 'Names' }}</option>
        <option value="copy">{{ ru ? 'Простой текст' : 'Plain text' }}</option>
        <option value="slides">{{ ru ? 'План слайдов' : 'Slide outline' }}</option>
      </select>
      <button @click="refresh">
        {{ ru ? 'Взять выделение (до 20)' : 'Read selection (up to 20)' }}
        <small v-if="task === 'copy'">{{
          ru
            ? 'До 200 текстов на слайдах. Неоднозначные замены форматированных фраз пропускаются.'
            : 'Up to 200 text layers on slides. Ambiguous changes to styled phrases are skipped.'
        }}</small>
      </button>
      <template v-if="task === 'slides' && draft.length">
        <details>
          <summary>{{ ru ? 'Тема бренда из JSON' : 'Brand theme from JSON' }}</summary>
          <textarea
            v-model="theme"
            :aria-label="ru ? 'Тема бренда' : 'Brand theme'"
            class="w-full"
            rows="4"
            maxlength="512"
            placeholder='{"background":"#102030","foreground":"#ffffff","accent":"#ffddaa","font":"Arial"}'
          />
          <small>{{
            ru
              ? 'layout — left, cover или center. Размер size — от 24 до 72.'
              : 'Use left, cover or center for layout and 24 to 72 for size.'
          }}</small>
          <TeamTemplates
            kind="brandLayout"
            :ru="ru"
            :content="palette ? JSON.stringify(palette) : ''"
            @load="theme = $event"
          />
          <div
            v-if="palette"
            class="p-2"
            :style="{
              backgroundColor: palette.background,
              color: palette.foreground,
              fontFamily: palette.font
            }"
          >
            <strong :style="{ color: palette.accent }">{{ palette.font }}</strong>
            <div>{{ draft[0]?.after }}</div>
          </div>
          <p v-else-if="theme.trim()" role="alert">
            {{
              ru
                ? 'Проверьте поля JSON и контраст текста и акцента с фоном (от 4,5).'
                : 'Check JSON fields and both text and accent contrast against the background (at least 4.5).'
            }}
          </p>
        </details>
        <label v-if="!theme.trim()"
          >{{ ru ? 'Цвет акцента' : 'Accent color' }}<input v-model="brand" type="color"
        /></label>
        <label
          ><input type="checkbox" v-model="grouped" />
          {{ ru ? 'Сгруппировать по #теме' : 'Group by #topic' }}</label
        >
        <label
          >{{ ru ? 'Переход в .fig' : 'Transition in .fig' }}
          <select v-model="entrance">
            <option value="">{{ ru ? 'Мгновенно' : 'Instant' }}</option>
            <option value="DISSOLVE">{{ ru ? 'Растворение' : 'Dissolve' }}</option>
            <option value="SLIDE_FROM_RIGHT">{{ ru ? 'Справа' : 'From right' }}</option>
            <option value="SLIDE_FROM_BOTTOM">{{ ru ? 'Снизу' : 'From bottom' }}</option>
          </select></label
        >
        <label v-if="entrance"
          >{{ ru ? 'Секунды' : 'Seconds' }}
          <AppNumberInput min="0.1" max="3" step="0.05" v-model="seconds"
        /></label>
      </template>
      <div v-for="item in draft" :key="item.id">
        <button class="break-words text-start" @click="focusNodes(store, [item.id])">
          {{ item.before }}
        </button>
        <textarea
          v-model="item.after"
          @input="item.choices = undefined"
          maxlength="500"
          :aria-label="item.before"
          class="w-full bg-transparent"
        />
        <template v-if="task === 'copy'">
          <label
            class="block"
            v-for="choice in styleChoices(store.graph.getNode(item.id), item)"
            :key="choice.start"
            >{{ ru ? 'Перенести оформление' : 'Keep formatting' }} «{{ choice.label }}» ({{
              choice.start + 1
            }})
            <select
              :value="item.choices?.[choice.start] ?? ''"
              @change="
                item.choices = {
                  ...item.choices,
                  [choice.start]: Number(($event.target as HTMLSelectElement).value)
                }
              "
            >
              <option disabled value="">
                {{ ru ? 'Выберите фрагмент' : 'Select occurrence' }}
              </option>
              <option v-for="offset in choice.positions" :key="offset" :value="offset">
                {{ offset + 1 }} ·
                {{ item.after.slice(Math.max(0, offset - 12), offset + choice.label.length + 12) }}
              </option>
            </select></label
          >
        </template>
        <button v-if="item.after !== item.before" @click="item.after = item.before">
          {{ ru ? 'Отклонить изменение' : 'Reject edit' }}
        </button>
        <label v-if="task === 'slides'"
          >{{ ru ? 'Заметки ведущего, только .fig' : 'Speaker notes, .fig only'
          }}<textarea v-model="notes[item.id]" maxlength="2000" class="w-full bg-transparent" />
        </label>
      </div>
      <template v-if="draft.length">
        <template v-if="localOnly">
          <SavedTemplates
            :kind="task"
            :ru="ru"
            :content="instruction"
            @load="instruction = $event"
          />
          <select
            :aria-label="ru ? 'Шаблон' : 'Preset'"
            @change="instruction = ($event.target as HTMLSelectElement).value"
          >
            <option value="">{{ ru ? 'Своя инструкция' : 'Custom prompt' }}</option>
            <option>
              {{
                ru ? 'Сократи, сохрани имена и числа' : 'Shorten while keeping names and numbers'
              }}
            </option>
            <option>
              {{ ru ? 'Деловой стиль без жаргона' : 'Professional tone without jargon' }}
            </option>
            <option>
              {{
                ru ? 'Главное решение одним предложением' : 'Summarize the decision in one sentence'
              }}
            </option>
            <option>{{ ru ? 'Начни с глагола действия' : 'Begin with an action verb' }}</option>
          </select>
          <input
            v-model="instruction"
            maxlength="500"
            :placeholder="ru ? 'Задача модели' : 'Model instruction'"
            class="bg-transparent"
          />
          <label v-if="task === 'slides'"
            >{{ ru ? 'Темы через запятую (до 12)' : 'Topics separated by commas (up to 12)' }}
            <input
              v-model="topics"
              maxlength="730"
              :disabled="busy"
              class="w-full"
              @input="clearBrief"
            />
          </label>
          <template v-if="task !== 'name'">
            <label
              >{{ ru ? 'Тон заголовков' : 'Headline tone' }}
              <select v-model="tone">
                <option value="professional">{{ ru ? 'Деловой' : 'Professional' }}</option>
                <option value="friendly">{{ ru ? 'Дружелюбный' : 'Friendly' }}</option>
                <option value="concise neutral">
                  {{ ru ? 'Нейтральный и краткий' : 'Concise and neutral' }}
                </option>
              </select>
            </label>
            <label>
              {{
                ru
                  ? 'Сохранить названия без изменений, по одному в строке'
                  : 'Keep exact names, one per line'
              }}
              <textarea
                v-model="protectedTerms"
                rows="2"
                maxlength="2000"
                class="w-full bg-transparent"
              />
            </label>
            <small v-if="draft.length > 20"
              >{{ ru ? 'Для смены тона запросов к модели' : 'Model requests for tone' }} ·
              {{ Math.ceil(draft.length / 20) }}</small
            >
            <button @click="generate('tone')">
              {{
                ru
                  ? 'Передать текущие заголовки локальной модели'
                  : 'Send current headlines to local model'
              }}
            </button>
            <template v-if="proposals.length">
              <small>{{
                ru ? 'Проверьте имена, единицы и смысл' : 'Verify names, units and meaning'
              }}</small>
              <div v-for="item in proposals" :key="item.id" class="break-words">
                {{ item.after }}
                <button
                  @click="item.after = draft.find((d) => d.id === item.id)?.after ?? item.before"
                >
                  {{ ru ? 'Оставить мой вариант' : 'Keep my version' }}
                </button>
              </div>
              <button @click="acceptTone">
                {{ ru ? 'Принять новые заголовки' : 'Accept revised headlines' }}
              </button>
              <button @click="proposals = []">{{ ru ? 'Отклонить' : 'Discard' }}</button>
            </template>
          </template>
          <button v-if="task === 'slides'" @click="generate('brief')">
            {{
              ru
                ? 'Передать заголовки локальной модели для группировки, резюме и заметок'
                : 'Send reviewed headlines to local model for grouping, summary and notes'
            }}
          </button>
          <div v-if="summary" class="break-words">
            <small>{{
              ru
                ? 'Сверьте выводы с исходными карточками'
                : 'Check the summary against the source cards'
            }}</small>
            <textarea
              v-model="summary"
              maxlength="500"
              class="w-full"
              :aria-label="ru ? 'Резюме' : 'Summary'"
            />
            <div v-for="group in groups" :key="group.label">
              <strong>{{ group.label }}</strong>
              <div v-for="id in group.ids" :key="id">
                {{ draft.find((card) => card.id === id)?.after }}
              </div>
            </div>
            <button
              v-if="draft.every((card) => store.graph.getNode(card.id)?.type === 'STICKY')"
              :disabled="busy"
              @click="arrange"
            >
              {{
                ru
                  ? 'Расставить стикеры по темам справа на доске'
                  : 'Arrange stickies by topic on the right of the board'
              }}
            </button>
            <button @click="clearBrief">
              {{ ru ? 'Исходный порядок' : 'Restore original order' }}
            </button>
          </div>
          <button :disabled="draft.length > 20" @click="generate()">
            {{
              ru ? 'Передать исходный список локальной модели' : 'Send source list to local model'
            }}
          </button>
        </template>
        <button v-if="task !== 'slides'" @click="apply">
          {{ ru ? 'Применить' : 'Apply edits' }}
        </button>
        <textarea
          v-else
          readonly
          :aria-label="ru ? 'Структура' : 'Outline'"
          :value="
            ordered()
              .map((d) => d.after)
              .join('\n\n')
          "
          class="w-full bg-transparent"
        />
        <button
          v-if="task === 'slides' && handoff.assets"
          :disabled="!!theme.trim() && !palette"
          @click="exportSlides(true)"
        >
          {{ ru ? 'Скачать .fig с заметками' : 'Download .fig with notes' }}
        </button>
        <button
          v-if="task === 'slides' && handoff.assets"
          :disabled="!!theme.trim() && !palette"
          @click="exportSlides()"
        >
          {{ ru ? 'Скачать PPTX' : 'Download PPTX' }}
        </button>
      </template>
    </fieldset>
    <button v-if="busy && controller" @click="controller?.abort()">
      {{ ru ? 'Отменить' : 'Cancel' }}
    </button>
    <p v-if="error" role="alert">
      {{
        ru
          ? 'Проверьте выделение и модель. Обновите исходный список.'
          : 'Check the selection and model. Refresh the source list.'
      }}
    </p>
  </details>
</template>
