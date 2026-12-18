<script setup lang="ts">
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { layerKey, readRevision } from '@/app/editor/handoff/revision'
import { compare, snapshot, type Version } from '@/app/editor/handoff/versions'
const props = defineProps<{ id: string; ru: boolean; editable: boolean; busy: boolean }>()
const emit = defineEmits<{ compare: [version: Version, title: string]; invalidate: [] }>()
const store = useEditorStore()
const remote = computed(() => cloudHandoff(store))
type Remote = NonNullable<ReturnType<typeof cloudHandoff>>
type Pin = Awaited<ReturnType<Remote['read']>>
type Row = Awaited<ReturnType<Remote['list']>>['versions'][number]
const key = useSceneComputed(() => {
  const node = store.graph.getNode(props.id)
  return node ? layerKey(node) : ''
})
const pin = shallowRef<Pin>()
const rows = shallowRef<Row[]>([])
const cursor = ref<string | null>(null),
  selected = ref(''),
  message = ref(''),
  working = ref(false)
const disabled = computed(() => props.busy || working.value)
let task = new AbortController()
let generation = 0
let saving = false
const tracked = shallowRef<Version>()
const changed = useSceneComputed(() => {
  const n = store.graph.getNode(props.id)
  return tracked.value && n
    ? compare(tracked.value.layers, snapshot(store.graph, n).layers).length
    : undefined
})
function cancel() {
  generation++
  task.abort()
  task = new AbortController()
  working.value = false
}
onBeforeUnmount(cancel)
async function perform(fn: (signal: AbortSignal) => Promise<void>) {
  if (disabled.value) return
  const job = generation
  working.value = true
  message.value = ''
  try {
    await fn(task.signal)
  } catch (e) {
    if (job !== generation) return
    const why = e instanceof Error ? e.message : ''
    if (why === 'changed' || (e instanceof Error && 'status' in e && e.status === 409)) {
      message.value = props.ru
        ? 'Макет или эталон изменился. Обновите список и проверьте версию перед повторной записью.'
        : 'Design or baseline changed. Refresh and review the version before retrying.'
      return
    }
    if (e instanceof Error && 'status' in e && [401, 403, 404].includes(Number(e.status))) {
      tracked.value = undefined
      rows.value = []
      pin.value = undefined
      selected.value = ''
      cursor.value = null
      emit('invalidate')
      message.value = props.ru
        ? 'Версия недоступна или доступ отозван.'
        : 'Version unavailable or access revoked.'
      return
    }
    message.value =
      why === 'absent' || why === 'ambiguous'
        ? props.ru
          ? 'В выбранной версии слой отсутствует или его нельзя однозначно определить.'
          : 'Layer missing or ambiguous in this version.'
        : props.ru
          ? 'Операция не выполнена. Проверьте доступ, версию и обновите список.'
          : 'Operation failed. Check access and refresh the list.'
  } finally {
    if (job === generation) working.value = false
  }
}
async function refresh() {
  cancel()
  rows.value = []
  pin.value = undefined
  tracked.value = undefined
  cursor.value = null
  selected.value = ''
  const api = remote.value
  if (!api || !key.value) return
  await perform(async (signal) => {
    const [value, page] = await Promise.all([api.read(key.value), api.list()])
    signal.throwIfAborted()
    pin.value = value
    rows.value = page.versions
    cursor.value = page.nextCursor
  })
}
watch(
  [remote, key],
  () => {
    emit('invalidate')
    void refresh()
  },
  { immediate: true }
)
// Uploading may create a checkpoint and announce it before the pin is committed.
watch(
  () => remote.value?.revision(),
  () => {
    if (!saving && !working.value && !props.busy) void refresh()
  }
)
function more() {
  const api = remote.value,
    before = cursor.value
  if (api && before)
    void perform(async (signal) => {
      const page = await api.list(before)
      signal.throwIfAborted()
      rows.value = [...rows.value, ...page.versions]
      cursor.value = page.nextCursor
    })
}
function change(clear: boolean) {
  const api = remote.value,
    prior = pin.value
  if (!api || prior === undefined || !props.editable) return
  if (
    prior &&
    !window.confirm(
      clear
        ? props.ru
          ? 'Снять эталон? Версия останется в истории.'
          : 'Clear the baseline? The version stays in history.'
        : props.ru
          ? 'Заменить эталон Cloud?'
          : 'Replace Cloud baseline?'
    )
  )
    return
  void perform(async (signal) => {
    const n = store.graph.getNode(props.id)
    if (!n) return
    const { layers, markers } = snapshot(store.graph, n)
    if (!clear && markers.length) store.writeHandoff(markers)
    saving = true
    try {
      await api.change(key.value, prior?.token ?? null, clear, signal, async (bytes) => {
        const saved = await readRevision(bytes, store, n, signal, {
          author: '',
          version: '',
          date: ''
        })
        if (compare(saved.layers, layers).length) throw Error('changed')
      })
    } finally {
      saving = false
    }
    if (!signal.aborted) void refresh()
  })
}
function open(usePin: boolean) {
  const api = remote.value
  const id = usePin ? pin.value?.versionId : selected.value
  if (!api || !id) return
  void perform(async (signal) => {
    const node = store.graph.getNode(props.id)
    if (!node) return
    const { bytes, version } = await api.open(id, signal)
    const result = await readRevision(bytes, store, node, signal, {
      author: version.createdBy.name ?? version.createdBy.id,
      date: version.createdAt,
      version: id
    })
    signal.throwIfAborted()
    if (usePin) tracked.value = result
    emit(
      'compare',
      result,
      usePin ? (props.ru ? 'Эталон Cloud' : 'Cloud baseline') : label(version)
    )
  })
}
function local(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file)
    void perform(async (signal) => {
      const n = store.graph.getNode(props.id)
      if (!n) return
      const original = await readRevision(
        new Uint8Array(await file.arrayBuffer()),
        store,
        n,
        signal,
        { author: '', date: new Date(file.lastModified).toISOString(), version: file.name }
      )
      signal.throwIfAborted()
      emit('compare', original, file.name)
    })
}
function label(v: Row) {
  return (
    (v.name ?? (props.ru ? 'Автосохранение' : 'Checkpoint')) +
    ' · ' +
    new Date(v.createdAt).toLocaleString() +
    ' · ' +
    v.id.slice(0, 8)
  )
}
</script>
<template>
  <div class="grid min-w-0 gap-2 border-t border-border pt-2">
    <template v-if="remote">
      <div class="flex justify-between">
        <strong>{{ ru ? 'Эталон Cloud' : 'Cloud baseline' }}</strong
        ><button :disabled="disabled" @click="refresh">↻ {{ ru ? 'Обновить' : 'Refresh' }}</button>
      </div>
      <span v-if="pin" class="break-words"
        >{{ pin.createdBy.name ?? pin.createdBy.id }} ·
        {{ new Date(pin.createdAt).toLocaleString() }} ·
        {{ pin.versionId?.slice(0, 8) ?? (ru ? 'Версия недоступна' : 'Version unavailable') }}</span
      >
      <span v-else-if="pin === null">{{ ru ? 'Эталон не задан' : 'No baseline' }}</span>
      <span v-if="changed !== undefined">{{ ru ? 'Изменений' : 'Changes' }} · {{ changed }}</span>
      <span v-else-if="pin?.current === false">{{
        ru ? 'В Cloud есть другая ревизия' : 'Cloud revision differs'
      }}</span>
      <button
        v-if="pin?.versionId"
        data-test-id="cloud-compare"
        :disabled="disabled"
        class="rounded bg-accent p-1 text-white"
        @click="open(true)"
      >
        {{ ru ? 'Сравнить с эталоном' : 'Compare baseline' }}
      </button>
      <template v-if="editable && pin !== undefined">
        <button
          data-test-id="cloud-pin"
          :disabled="disabled"
          class="rounded border border-border p-1"
          @click="change(false)"
        >
          {{
            pin
              ? ru
                ? 'Заменить эталон'
                : 'Replace baseline'
              : ru
                ? 'Зафиксировать в Cloud'
                : 'Pin in Cloud'
          }}
        </button>
        <button v-if="pin" :disabled="disabled" @click="change(true)">
          {{ ru ? 'Снять эталон' : 'Clear baseline' }}
        </button>
      </template>
      <select
        v-model="selected"
        data-test-id="revision-select"
        class="min-w-0 rounded border border-border bg-panel p-1"
        :disabled="disabled"
      >
        <option value="">{{ ru ? 'История версий' : 'Version history' }}</option>
        <option v-for="v in rows" :key="v.id" :value="v.id">{{ label(v) }}</option>
      </select>
      <button v-if="cursor" :disabled="disabled" @click="more">
        {{ ru ? 'Загрузить ещё' : 'Load more' }}
      </button>
      <button
        data-test-id="revision-open"
        class="rounded border border-border p-1 disabled:opacity-40"
        :disabled="disabled || !selected"
        @click="open(false)"
      >
        {{ ru ? 'Сравнить с версией' : 'Compare version' }}
      </button>
    </template>
    <label class="cursor-pointer text-accent"
      >{{ ru ? 'Сравнить с файлом .fig…' : 'Compare with .fig file…'
      }}<input
        data-test-id="revision-file"
        type="file"
        class="sr-only"
        accept=".fig"
        :disabled="disabled"
        @change="local"
    /></label>
    <span v-if="working">{{ ru ? 'Загрузка…' : 'Loading…' }}</span>
    <span v-if="message" role="alert">{{ message }}</span>
  </div>
</template>
