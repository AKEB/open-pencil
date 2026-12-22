<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount, watch } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import {
  applyRoomReview,
  geometryOfRevision,
  reviewRoom,
  type Decision
} from '@/app/editor/handoff/room-merge'

const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const remote = computed(() => cloudHandoff(store))
const selected = computed(() =>
  store.state.selectedIds.size === 1 ? [...store.state.selectedIds][0] : undefined
)
type Client = NonNullable<ReturnType<typeof cloudHandoff>>
type Row = Awaited<ReturnType<Client['list']>>['versions'][number]
const rows = shallowRef<Row[]>([])
const more = ref<string | null>(null)
const base = ref(''),
  branch = ref(''),
  busy = ref(false),
  message = ref('')
const choices = ref<Record<number, Decision>>({})
const preview = shallowRef<ReturnType<typeof reviewRoom>>()
const receipt = shallowRef<Blob>()
const pending = computed(
  () =>
    preview.value?.changes.some((c) => !choices.value[c.index]) ||
    !preview.value?.changes.some((c) => choices.value[c.index] === 'incoming')
)
let controller = new AbortController()
let head = ''
function cancel() {
  controller.abort()
  controller = new AbortController()
  preview.value = undefined
  busy.value = false
  message.value = ''
}
onBeforeUnmount(cancel)
watch(
  [remote, selected],
  () => {
    cancel()
    rows.value = []
    more.value = null
    base.value = ''
    branch.value = ''
    receipt.value = undefined
  },
  { flush: 'sync' }
)
watch([base, branch], cancel, { flush: 'sync' })

async function run(action: (api: Client, signal: AbortSignal) => Promise<void>) {
  const api = remote.value
  if (!api || busy.value) return
  const signal = controller.signal
  busy.value = true
  message.value = ''
  try {
    await action(api, signal)
  } catch {
    if (!signal.aborted) {
      preview.value = undefined
      message.value = ru
        ? 'Проверьте доступ, версии и структуру слоёв. Повторите сравнение.'
        : 'Check permissions, versions and layer structure. Compare again.'
    }
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
function list(next = false) {
  void run(async (api, signal) => {
    const result = await api.list(next ? (more.value ?? undefined) : undefined)
    signal.throwIfAborted()
    rows.value = next ? [...rows.value, ...result.versions] : result.versions
    more.value = result.nextCursor
    preview.value = undefined
  })
}
function review() {
  void run(async (api, signal) => {
    const id = selected.value
    const live = id && store.graph.getNode(id)
    if (!live) return
    const revision = store.state.sceneVersion
    head = await api.mergeHead()
    const read = async (key: string) => {
      const file = await api.open(key, signal)
      return geometryOfRevision(file.bytes, live, signal)
    }
    const before = await read(base.value)
    const other = await read(branch.value)
    signal.throwIfAborted()
    if (revision !== store.state.sceneVersion) throw new Error('Scene changed')
    const result = reviewRoom(store, live.id, before, other)
    choices.value = {}
    for (const change of result.changes)
      if (!change.conflict) choices.value[change.index] = 'incoming'
    preview.value = result
    if (!result.changes.length)
      message.value = ru ? 'Нет доступных изменений.' : 'No mergeable changes.'
  })
}
function merge() {
  const item = preview.value
  if (!item || pending.value) return
  void run(async (api, signal) => {
    const latest = await api.mergeHead(head)
    signal.throwIfAborted()
    if (head !== latest) throw new Error('Cloud revision changed')
    const decisions = item.changes.map(({ name, ...row }) => {
      const choice = choices.value[row.index]
      if (row.field === 'text')
        return { index: row.index, key: row.key, field: row.field, conflict: row.conflict, choice }
      return { ...row, choice }
    })
    const data = new Blob(
      [
        JSON.stringify(
          { base: base.value, branch: branch.value, head, layer: item.root, decisions },
          null,
          2
        )
      ],
      { type: 'application/json' }
    )
    if (!applyRoomReview(store, item, choices.value)) return
    receipt.value = data
    preview.value = undefined
    message.value = ru
      ? 'Применено в комнате. Для возврата отмените последнее действие.'
      : 'Merged into the room. Undo to restore the previous values.'
  })
}
function format(v: string | number | { parent: string; x: number; y: number }) {
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number') return String(v)
  return (preview.value?.scene.get(v.parent)?.name ?? v.parent) + ' (' + v.x + ', ' + v.y + ')'
}
</script>
<template>
  <details
    v-if="remote && selected"
    class="max-h-64 shrink-0 overflow-auto border-b border-border p-2 text-xs"
  >
    <summary>{{ ru ? 'Слияние слоёв из Cloud' : 'Merge layers from Cloud' }}</summary>
    <fieldset class="grid min-w-0 gap-2 py-2" :disabled="busy">
      <p>
        {{
          ru
            ? 'Сравните выделенный объект в двух версиях с текущим. До 500 слоёв без автолейаута. Размеры фигур и фреймов, позиции дочерних слоёв и перенос одного слоя в конец фрейма. Можно сравнить простой текст без переменных и смешанных стилей до 4 000 знаков. Оформление останется текущим.'
            : 'Compare the selection across two saved versions and this room. Up to 500 free-layout layers. Merge shape and frame sizes, child positions and one move to the end of a frame. Compare up to 4,000 characters of plain text without bindings or mixed styles. Appearance stays local.'
        }}
      </p>
      <button type="button" @click="list()">{{ ru ? 'Загрузить версии' : 'Load versions' }}</button>
      <button v-if="more" type="button" @click="list(true)">
        {{ ru ? 'Ещё версии' : 'Older versions' }}
      </button>
      <template v-if="rows.length">
        <label
          >{{ ru ? 'Общая база' : 'Common base' }}
          <select v-model="base" class="w-full">
            <option value="">—</option>
            <option v-for="v in rows" :key="v.id" :value="v.id">
              {{ v.name }} · {{ new Date(v.createdAt).toLocaleString() }} · {{ v.id.slice(0, 8) }}
            </option>
          </select>
        </label>
        <label
          >{{ ru ? 'Ветка' : 'Incoming version' }}
          <select v-model="branch" class="w-full">
            <option value="">—</option>
            <option v-for="v in rows" :key="v.id" :value="v.id">
              {{ v.name }} · {{ new Date(v.createdAt).toLocaleString() }} · {{ v.id.slice(0, 8) }}
            </option>
          </select>
        </label>
        <button type="button" :disabled="!base || !branch || base === branch" @click="review">
          {{ ru ? 'Сравнить' : 'Review' }}
        </button>
        <label v-for="item in preview?.changes" :key="item.index" class="grid gap-1 break-words">
          <strong v-if="item.conflict">{{ ru ? 'Конфликт' : 'Conflict' }}</strong>
          {{ item.name }} · {{ item.field }} · {{ ru ? 'База' : 'Base' }} {{ format(item.before) }}
          <select v-model="choices[item.index]" class="w-full">
            <option disabled :value="undefined">{{ ru ? 'Выбрать' : 'Choose' }}</option>
            <option value="live">{{ ru ? 'Сейчас' : 'Current' }} · {{ format(item.live) }}</option>
            <option value="incoming">
              {{ ru ? 'Ветка' : 'Incoming' }} · {{ format(item.incoming) }}
            </option>
          </select>
        </label>
        <button v-if="preview?.changes.length" type="button" :disabled="pending" @click="merge">
          {{ ru ? 'Применить выбранное' : 'Apply selection' }}
        </button>
      </template>
      <button
        v-if="receipt"
        type="button"
        @click="downloadBlob(receipt, 'geometry-merge.json', 'application/json')"
      >
        {{ ru ? 'Скачать журнал решений' : 'Download decisions' }}
      </button>
      <span role="status">{{ message }}</span>
    </fieldset>
  </details>
</template>
