<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, ref, watch, onScopeDispose } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'

import { cloudHandoff, isCloudBinding } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { bitmap } from '@/app/editor/handoff/photo-bitmap'
import { findPhotos, teamPhotoAccess, rankedPhotos } from '@/app/editor/handoff/photo-search'
import { paintKind } from '@/app/editor/handoff/retouch'
import { focusNodes } from '@/app/editor/selection/focus'
import { allTabs, getTabById, switchTab } from '@/app/tabs'

const { id, ru, query } = defineProps<{ id: string; ru: boolean; query: () => Uint8ClampedArray }>()
const source = useEditorStore()
const chosen = ref<string[]>([])
function candidate(tab: string) {
  const s = getTabById(tab)?.store
  const binding = s?.getStorageBinding()
  if (
    !s ||
    (binding && !isCloudBinding(binding)) ||
    !resolveEditorProfile(s.state).edits ||
    s.state.preparation
  )
    return undefined
  return s
}
const options = computed(() =>
  allTabs.value.filter((t) => !t.isHome && !t.isNewFile && candidate(t.id))
)
type Match = {
  tab: string
  page: string
  id: string
  hash: string
  score: number
  grant: () => Promise<boolean>
  active: () => boolean
}
function valid(item: Match) {
  const s = candidate(item.tab)
  if (
    !s ||
    !item.active() ||
    !chosen.value.includes(item.tab) ||
    s.state.currentPageId !== item.page
  )
    return
  const n = s.graph.getNode(item.id)
  if (n?.fills[0]?.imageHash === item.hash && paintKind(s.graph, item.page, item.id) === 'photo')
    return n
}
const matches = ref<Match[]>([])
let job = 0
const running = ref(false),
  done = ref(false)
function reset() {
  job++
  matches.value = []
  running.value = false
  done.value = false
}
watch(chosen, reset)
onScopeDispose(reset)
async function search() {
  reset()
  const current = job,
    pattern = query()
  running.value = true
  const currentSearch = () => job === current
  const found: Match[] = []
  try {
    for (const tab of chosen.value) {
      const s = candidate(tab)
      if (!s) continue
      const page = s.state.currentPageId
      const remote = cloudHandoff(s)
      const active = () =>
        candidate(tab) === s &&
        s.state.currentPageId === page &&
        Boolean(s.getStorageBinding()) === Boolean(remote)
      const grant = async () => {
        if (!active()) return false
        if (!remote) return true
        return teamPhotoAccess(await remote.photoAccess()) && active()
      }
      const results = await findPhotos(
        {
          graph: s.graph,
          page,
          grant,
          active: () => currentSearch() && active(),
          excluded: s === source ? id : undefined
        },
        pattern,
        (data) => bitmap(data, 48)
      )
      if (current !== job) return
      for (const result of results) found.push({ ...result, tab, page, grant, active })
    }
    if (job === current) {
      const ranked = await rankedPhotos(found)
      if (job !== current) return
      matches.value = ranked.filter(valid)
      done.value = true
    }
  } finally {
    if (job === current) running.value = false
  }
}
let checking = false
useIntervalFn(async () => {
  if (checking || !matches.value.length) return
  checking = true
  const current = job
  try {
    const denied = new Set<string>()
    const tabs = new Map(matches.value.map((item) => [item.tab, item.grant]))
    for (const [tab, grant] of tabs) {
      if (!(await grant().catch(() => false))) denied.add(tab)
    }
    if (current === job && denied.size)
      matches.value = matches.value.filter((item) => !denied.has(item.tab))
  } finally {
    checking = false
  }
}, 5000)
async function jump(item: Match) {
  const current = job
  const allowed = await item.grant().catch(() => false)
  if (current !== job) return
  const s = candidate(item.tab)
  if (!allowed || !s || !valid(item)) {
    reset()
    return
  }
  if (switchTab(item.tab) || s === source) focusNodes(s, [item.id])
}
</script>
<template>
  <details v-if="options.length" data-test-id="photo-matches">
    <summary>{{ ru ? 'Поиск по выделенной области' : 'Find similar by marked area' }}</summary>
    <p>
      {{
        ru
          ? 'До 48 фото на текущей странице открытого файла. Для Cloud нужны права редактора команды. Изображения остаются на устройстве.'
          : 'Search up to 48 photos on the current page of each selected open file, on device. Cloud requires team editor rights.'
      }}
    </p>
    <div class="grid gap-1">
      <label v-for="t in options" :key="t.id"
        ><input type="checkbox" v-model="chosen" :value="t.id" />{{ t.name }}</label
      >
      <button :disabled="running || !chosen.length" @click="search">
        {{ ru ? 'Найти похожие' : 'Find similar images' }}
      </button>
      <template v-for="m in matches" :key="m.tab + m.id">
        <button v-if="valid(m)" @click="jump(m)">
          {{ getTabById(m.tab)?.store.state.documentName }} · {{ valid(m)?.name }} · {{ m.score }}%
        </button>
      </template>
      <small v-if="done && !matches.length">{{ ru ? 'Совпадений нет' : 'No matches' }}</small>
    </div>
  </details>
</template>
