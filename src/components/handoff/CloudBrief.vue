<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import {
  mergeSections,
  combineSections,
  type SectionMerge
} from '@/app/editor/handoff/merge-sections'
const { layer, ru, editable } = defineProps<{ layer: string; ru: boolean; editable: boolean }>()
const text = defineModel<string>('text', { required: true })
const store = useEditorStore()
const api = computed(() => cloudHandoff(store))
type Result = Awaited<ReturnType<NonNullable<typeof api.value>['requirements']>>
const current = ref<Result>(),
  pending = ref<Result>()
type Viewer = Awaited<ReturnType<NonNullable<typeof api.value>['briefEditors']>>[number]
const viewers = ref<Viewer[]>()
const writeAllowed = computed(() => (pending.value ?? current.value)?.canWrite ?? editable)
async function delegate(row?: Viewer) {
  const client = api.value
  if (!client || busy.value || !current.value?.canManage) return
  const job = ++request
  busy.value = true
  failed.value = false
  try {
    const list = await client.briefEditors(
      row ? { grant: row.id, expected: row.briefEditor, enabled: !row.briefEditor } : undefined
    )
    if (job === request) viewers.value = list
  } catch {
    if (job === request) {
      failed.value = true
      viewers.value = undefined
    }
  } finally {
    if (job === request) busy.value = false
  }
}
const parts = ref<SectionMerge[]>([])
const busy = ref(false),
  failed = ref(false),
  initial = ref(''),
  confirmed = ref(false)
const restoring = ref<string>()
watch(
  [text, () => editable, current],
  () => {
    restoring.value = undefined
  },
  { flush: 'sync' }
)
function useDraft(id: string) {
  if (!writeAllowed.value || busy.value || pending.value || id !== restoring.value) return
  const entry = current.value?.history.find((item) => item.id === id)
  if (!entry) return
  confirmed.value = false
  restoring.value = undefined
  text.value = entry.text
}
const discussion = ref<Result>()
const comment = ref('')
async function discuss(send: boolean) {
  const client = api.value
  const before = discussion.value
  if (!client || busy.value || (send && (!before?.design || !comment.value.trim()))) return
  const job = ++request
  busy.value = true
  failed.value = false
  try {
    const response = await client.requirements(
      layer,
      send && before?.design
        ? { design: before.design, base: before.history.at(0)?.id ?? null, text: comment.value }
        : undefined,
      true
    )
    if (job !== request) return
    discussion.value = response
    failed.value = response.conflict
    if (send && !response.conflict) comment.value = ''
  } catch {
    if (job === request) {
      failed.value = true
      discussion.value = undefined
    }
  } finally {
    if (job === request) busy.value = false
  }
}
let request = 0
function clear() {
  viewers.value = undefined
  discussion.value = undefined
  comment.value = ''
  restoring.value = undefined
  request++
  busy.value = false
  failed.value = false
  confirmed.value = false
  pending.value = undefined
  current.value = undefined
  parts.value = []
}
watch([api, () => layer], clear, { flush: 'sync' })
onBeforeUnmount(clear)
function receive(save: boolean, base: Result['history'][number] | undefined, result: Result) {
  const incoming = result.history.at(0)
  if (
    (!save || result.conflict) &&
    incoming &&
    incoming.id !== base?.id &&
    incoming.text !== text.value
  ) {
    initial.value = text.value
    parts.value = mergeSections(base?.text ?? '', text.value, incoming.text)
    pending.value = result
  } else {
    current.value = result
    confirmed.value = save && !result.conflict
    failed.value = result.conflict
  }
}
async function sync(save: boolean) {
  const client = api.value
  if (!client || busy.value) return
  const before = current.value
  if (save && (!writeAllowed.value || !before?.design || pending.value)) return
  restoring.value = undefined
  const job = ++request
  const local = text.value
  busy.value = true
  failed.value = false
  confirmed.value = false
  try {
    const base = before?.history.at(0)
    const result = await client.requirements(
      layer,
      save && before?.design
        ? { design: before.design, base: base?.id ?? null, text: local }
        : undefined
    )
    if (request !== job) return
    receive(save, base, result)
  } catch {
    if (request === job) failed.value = true
  } finally {
    if (request === job) busy.value = false
  }
}
function merge() {
  if (initial.value !== text.value || !writeAllowed.value) return
  try {
    text.value = combineSections(parts.value)
    current.value = pending.value
    pending.value = undefined
    failed.value = false
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <details v-if="api">
    <summary>{{ ru ? 'История требований в Cloud' : 'Cloud brief history' }}</summary>
    <p>
      {{
        ru
          ? 'Общий текст связан с сохранённой версией макета. Приёмка выполняется отдельно.'
          : 'Shared text links to a saved design. Acceptance is separate.'
      }}
    </p>
    <details>
      <summary>{{ ru ? 'Обсуждение требований' : 'Brief discussion' }}</summary>
      <button :disabled="busy" @click="discuss(false)">
        {{ ru ? 'Загрузить последние 20 сообщений' : 'Load last 20 messages' }}
      </button>
      <template v-if="discussion?.design">
        <textarea
          v-model="comment"
          :disabled="busy"
          maxlength="4000"
          :aria-label="ru ? 'Комментарий' : 'Comment'"
        />
        <button :disabled="busy || !comment.trim()" @click="discuss(true)">
          {{ ru ? 'Отправить комментарий' : 'Post comment' }}
        </button>
        <p v-for="entry in discussion.history" :key="entry.id">
          {{ entry.createdAt }} · {{ entry.text }}
        </p>
      </template>
    </details>
    <button :disabled="busy || !!pending" @click="sync(false)">
      {{ ru ? 'Сравнить с Cloud' : 'Compare with Cloud' }}
    </button>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Обновите версию и проверьте длину текста и права. Черновик сохранён в поле.'
          : 'Check revision, length and access. Draft kept in the editor.'
      }}
    </p>
    <template v-if="pending">
      <strong>{{ ru ? 'Изменения в Cloud' : 'Changes in Cloud' }}</strong>
      <div v-for="(part, index) in parts" :key="index">
        <template v-if="part.conflict">
          <label
            ><input v-model="part.choice" type="radio" value="local" />{{
              ru ? 'Мой текст' : 'Mine'
            }}</label
          >
          <p class="whitespace-pre-wrap break-words">{{ part.local }}</p>
          <label><input v-model="part.choice" type="radio" value="remote" />Cloud</label>
          <p class="whitespace-pre-wrap break-words">{{ part.remote }}</p>
        </template>
        <p v-else class="whitespace-pre-wrap break-words">
          {{ part.choice === 'local' ? part.local : part.remote }}
        </p>
      </div>
      <button
        v-if="writeAllowed"
        :disabled="parts.some((p) => !p.choice) || text !== initial"
        @click="merge"
      >
        {{ ru ? 'Объединить в черновик' : 'Merge into draft' }}
      </button>
      <button @click="pending = undefined">{{ ru ? 'Отмена' : 'Cancel' }}</button>
    </template>
    <template v-else-if="current">
      <details v-if="current.canManage">
        <summary>{{ ru ? 'Кто может менять требования' : 'Brief editors' }}</summary>
        <button :disabled="busy" @click="delegate()">
          {{ ru ? 'Показать приглашённых читателей' : 'List invited viewers' }}
        </button>
        <p v-if="viewers?.length === 0">
          {{ ru ? 'Прямых приглашений нет' : 'No directly invited viewers' }}
        </p>
        <button
          v-for="viewer in viewers"
          :key="viewer.id"
          :disabled="busy"
          @click="delegate(viewer)"
        >
          {{ viewer.userId }} ·
          {{
            viewer.briefEditor
              ? ru
                ? 'Отозвать правку текста'
                : 'Revoke text editing'
              : ru
                ? 'Разрешить правку текста'
                : 'Allow text editing'
          }}
        </button>
      </details>
      <textarea
        v-if="!editable && writeAllowed"
        v-model="text"
        :disabled="busy"
        maxlength="4000"
        :aria-label="ru ? 'Текст требований' : 'Brief text'"
      />
      <p>{{ ru ? 'Версия дизайна' : 'Design revision' }} · {{ current.design ?? '—' }}</p>
      <button
        v-if="writeAllowed"
        :disabled="busy || !current.design || !text.trim()"
        @click="sync(true)"
      >
        {{ ru ? 'Сохранить текст в Cloud' : 'Save text to Cloud' }}
      </button>
      <small v-if="confirmed && current.history[0]?.text === text.trim()" role="status">{{
        ru ? 'Сохранено' : 'Saved'
      }}</small>
      <details v-for="entry in current.history" :key="entry.id">
        <summary>
          {{ new Date(entry.createdAt).toLocaleString() }} · {{ entry.design.slice(0, 8) }}
        </summary>
        <p class="whitespace-pre-wrap break-words">{{ entry.text }}</p>
        <template v-if="writeAllowed && !busy && entry.text !== text">
          <template v-if="restoring === entry.id">
            <p>
              {{
                ru
                  ? 'Заменить черновик? Сохранение в Cloud создаст новую версию текста. Макет не изменится.'
                  : 'Replace the draft? Saving to Cloud will create a new text revision and keep the current design.'
              }}
            </p>
            <button @click="useDraft(entry.id)">
              {{ ru ? 'Заменить черновик' : 'Replace draft' }}
            </button>
            <button @click="restoring = undefined">{{ ru ? 'Отмена' : 'Cancel' }}</button>
          </template>
          <button v-else @click="restoring = entry.id">
            {{ ru ? 'Восстановить в черновик' : 'Restore to draft' }}
          </button>
        </template>
      </details>
    </template>
  </details>
</template>
