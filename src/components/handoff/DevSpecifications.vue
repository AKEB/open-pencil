<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { resolveEditorProfile, handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { addCard, cardSource } from '@/app/editor/handoff/cards'
import { lines, acceptSpec, specifications, specDigest } from '@/app/editor/handoff/specification'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'

import BriefEditor from './BriefEditor.vue'
import CloudBrief from './CloudBrief.vue'
const { ru, id: inputId } = defineProps<{ ru: boolean; id?: string }>()
const store = useEditorStore()
const source = useSceneComputed(() => (inputId ? cardSource(store.graph, inputId) : undefined))
function insert() {
  if (!inputId || !canEdit.value || current.value?.version !== version.value) return
  if (!handoffProfile(store.state).inspecting || !store.leaveCanvasView()) return
  try {
    if (!resolveEditorProfile(store.state).edits) return
    const id = addCard(store, inputId)
    focusNodesOnTheirPage(store, [id])
  } catch {
    failed.value = true
  } finally {
    store.startInspect()
  }
}
const issue = ref('')
const open = ref(false),
  draft = ref(''),
  failed = ref(false),
  digest = ref(''),
  busy = ref(false)
const pageId = computed(() => store.state.currentPageId)
const entries = useSceneComputed(() => {
  const page = store.graph.getNode(store.graph.rootId)
  return page && open.value ? specifications(page) : []
})
const current = computed(() => entries.value.find((s) => s.layer === inputId))
const canEdit = useSceneComputed(
  () => !!inputId && !store.graph.getNode(inputId)?.locked && handoffProfile(store.state).annotate
)
const detached = useSceneComputed(() => entries.value.filter((s) => !store.graph.getNode(s.layer)))
const version = ref<string>()
watch([pageId, () => inputId, open], () => {
  draft.value = current.value?.text ?? ''
  issue.value = current.value?.issue ?? ''
  version.value = current.value?.version
  failed.value = false
})
watch([open, current, () => store.state.sceneVersion], async (_, __, cleanup) => {
  digest.value = ''
  const node = inputId && store.graph.getNode(inputId)
  if (!node || !current.value) return
  let cancelled = false
  cleanup(() => {
    cancelled = true
  })
  const result = await specDigest(store.graph, node)
  if (!cancelled) digest.value = result
})
async function accept() {
  const graph = store.graph,
    n = inputId && graph.getNode(inputId),
    revision = store.state.sceneVersion
  if (!n || !canEdit.value) return
  busy.value = true
  try {
    const change = await acceptSpec(graph, n, draft.value, issue.value)
    if (
      store.graph !== graph ||
      revision !== store.state.sceneVersion ||
      inputId !== n.id ||
      !canEdit.value ||
      version.value !== current.value?.version ||
      pageId.value !== graph.pageOf(n.id)
    )
      throw new Error('Unable to complete Dev Specifications operation')
    store.writeHandoff([change])
    version.value = current.value?.version
    failed.value = false
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details
    data-test-id="requirements"
    class="p-3"
    @toggle="open = ($event.target as HTMLDetailsElement).open"
  >
    <summary>{{ ru ? 'Требования' : 'Requirements' }}</summary>
    <div v-if="open" class="grid gap-2">
      <div v-if="source">
        <small v-if="source.deleted">{{
          ru ? 'Исходный слой удалён' : 'Source layer deleted'
        }}</small>
        <template v-else>
          <strong v-if="source.outdated">{{
            ru ? 'Есть новая версия требований' : 'Requirements updated'
          }}</strong>
          <button @click="focusNodesOnTheirPage(store, [source.layer])">
            {{ ru ? 'Перейти к исходному слою' : 'Go to source layer' }}
          </button>
        </template>
      </div>
      <template v-if="current">
        <small>{{ ru ? 'Принято' : 'Accepted' }} · {{ current.version.slice(0, 8) }}</small>
        <strong v-if="digest && digest !== current.digest">{{
          ru ? 'Макет изменён' : 'Design changed'
        }}</strong>
        <button v-if="canEdit" :disabled="busy || version !== current.version" @click="insert">
          {{ ru ? 'Добавить на холст принятую версию' : 'Insert accepted version on canvas' }}
        </button>
        <code v-if="current.issue">{{ current.issue }}</code>
        <div class="break-words">
          <template v-for="(line, i) in lines(current.text)" :key="i">
            <h4 v-if="line.kind === 'heading'" class="font-bold">{{ line.body }}</h4>
            <label v-else-if="line.kind === 'bullet' && /^\[[ xX]\] /.test(line.body)"
              ><input type="checkbox" disabled :checked="line.body[1] !== ' '" />
              {{ line.body.slice(4) }}</label
            >
            <p v-else-if="line.kind === 'bullet'" class="ps-2">• {{ line.body }}</p>
            <p v-else class="whitespace-pre-wrap">{{ line.body }}</p>
          </template>
        </div>
      </template>
      <CloudBrief
        v-if="inputId"
        v-model:text="draft"
        :layer="inputId"
        :ru="ru"
        :editable="canEdit"
      />
      <template v-if="canEdit">
        <BriefEditor :key="inputId" v-model:text="draft" v-model:issue="issue" :ru="ru" />
        <input
          v-model="issue"
          :aria-label="ru ? 'Задача' : 'Issue'"
          class="bg-transparent"
          placeholder="PROJ-123"
          maxlength="32"
        />
        <small>{{
          ru ? '# Заголовок, - пункт, - [x] сделано' : '# Heading, - item, - [x] done'
        }}</small>
        <textarea
          v-model="draft"
          maxlength="4000"
          rows="4"
          :aria-label="ru ? 'Требования' : 'Requirements'"
          class="border border-border bg-transparent p-1"
        />
        <button
          :disabled="busy || !draft.trim() || draft.length > 4000 || draft.split('\n').length > 100"
          @click="accept"
        >
          {{ ru ? 'Принять для текущего слоя' : 'Accept for current layer' }}
        </button>
        <p v-if="failed" role="alert">
          {{
            ru
              ? 'Проверьте изменения и выберите слой заново.'
              : 'Review changes and select the layer again.'
          }}
        </p>
      </template>
      <details v-if="entries.length">
        <summary>{{ ru ? 'Все требования' : 'All requirements' }} · {{ entries.length }}</summary>
        <article v-for="item in entries" :key="item.version" class="my-3 break-words">
          <button
            v-if="!detached.includes(item)"
            class="text-accent"
            @click="focusNodesOnTheirPage(store, [item.layer])"
          >
            {{ item.name }}
          </button>
          <strong v-else>{{ item.name }}</strong>
          <p>{{ item.issue }} · {{ item.version.slice(0, 8) }}</p>
          <p class="whitespace-pre-wrap">{{ item.text }}</p>
        </article>
      </details>
      <div v-for="item in detached" :key="item.version" class="break-words">
        <strong>{{ ru ? 'Слой удалён' : 'Deleted layer' }} · {{ item.name }}</strong>
        <p>{{ item.text }}</p>
      </div>
    </div>
  </details>
</template>
