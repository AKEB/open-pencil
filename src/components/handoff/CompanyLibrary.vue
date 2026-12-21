<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { ref, shallowRef, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'

import { useEditorStore } from '@/app/editor/active-store'
import { companyMappings, gitlabLibrary } from '@/app/editor/handoff/mapping'
import { field } from '@/app/editor/handoff/measure'
const restore = shallowRef<() => void>()
defineProps<{ ru: boolean }>()
const store = useEditorStore()
const manifest = ref('mglabs.json'),
  auto = ref(false)
const project = ref(''),
  branch = ref('main'),
  expected = ref(''),
  token = ref(''),
  local = ref(''),
  busy = ref(false),
  failed = ref(false)
const preview = shallowRef<{ changes: ReturnType<typeof companyMappings>; revision: string }>()
let job = 0
watch(
  [
    project,
    branch,
    manifest,
    expected,
    local,
    () => store.state.sceneVersion,
    () => store.state.currentPageId,
    () => store.graph
  ],
  () => {
    job++
    preview.value = undefined
    failed.value = false
  },
  { flush: 'sync' }
)
watch(
  [project, branch, manifest, expected, local, token],
  () => {
    auto.value = false
  },
  { flush: 'sync' }
)
useIntervalFn(() => {
  if (auto.value && document.visibilityState === 'visible' && !busy.value && !token.value)
    void read(true, true)
}, 300000)
async function read(remote: boolean, automatic = false) {
  const current = ++job
  busy.value = true
  failed.value = false
  if (!automatic) preview.value = undefined
  try {
    const secret = token.value
    token.value = ''
    const file = remote
      ? await gitlabLibrary(project.value, branch.value, secret, expected.value, manifest.value)
      : { revision: 'JSON', json: local.value }
    if (job === current)
      preview.value = {
        revision: file.revision,
        changes: companyMappings(store.graph, store.state.currentPageId, file.json)
      }
  } catch {
    if (job === current) {
      failed.value = true
      preview.value = undefined
      auto.value = false
    }
  } finally {
    busy.value = false
  }
}
function apply() {
  const rights = handoffProfile(store.state)
  if (!preview.value || !rights.annotate || rights.inspectDisabled || !rights.design) return
  const changes = preview.value.changes
  const graph = store.graph
  const prior: { id: string; key: 'mapping'; value: string | null }[] = []
  for (const { id, key } of changes) {
    const node = graph.getNode(id)
    if (!node || node.locked) {
      failed.value = true
      return
    }
    prior.push({ id, key, value: field(node, key) ?? null })
  }
  store.writeHandoff(changes)
  restore.value = () => {
    restore.value = undefined
    const rights = handoffProfile(store.state)
    if (
      graph !== store.graph ||
      !rights.annotate ||
      rights.inspectDisabled ||
      !rights.design ||
      changes.some(({ id, value }) => {
        const node = graph.getNode(id)
        return !node || node.locked || field(node, 'mapping') !== value
      })
    ) {
      failed.value = true
      return
    }
    store.writeHandoff(prior)
  }
  preview.value = undefined
}
</script>
<template>
  <details data-test-id="company-library" class="min-w-0">
    <summary>{{ ru ? 'Библиотека страницы' : 'Page library' }} · GitLab</summary>
    <div class="grid grid-cols-1 gap-2">
      <small>{{
        ru ? 'Проект HTTPS, путь к JSON от корня' : 'HTTPS project, relative path to JSON'
      }}</small>
      <input v-model.trim="project" aria-label="GitLab" placeholder="https://gitlab.com/team/ui" />
      <input v-model.trim="manifest" aria-label="Manifest path" />
      <label
        ><input v-model="auto" type="checkbox" :disabled="!!token || !project || busy" />{{
          ru
            ? 'Проверять каждые 5 минут без токена, применять вручную'
            : 'Check every 5 min without a token, apply manually'
        }}</label
      >
      <input v-model.trim="branch" aria-label="Git ref" />
      <input
        v-model.trim="expected"
        aria-label="Expected commit"
        :placeholder="ru ? 'Ожидаемый SHA (необязательно)' : 'Expected SHA (optional)'"
      />
      <input
        v-model="token"
        type="password"
        autocomplete="off"
        aria-label="GitLab token"
        placeholder="read_repository"
      />
      <button :disabled="busy || !project" @click="read(true)">
        {{ ru ? 'Прочитать из GitLab' : 'Read from GitLab' }}
      </button>
      <textarea v-model="local" aria-label="mglabs.json" placeholder="mglabs.json" />
      <button :disabled="busy || !local" @click="read(false)">
        {{ ru ? 'Проверить JSON' : 'Check JSON' }}
      </button>
      <small v-if="failed" role="alert">{{
        ru
          ? 'Проверьте доступ, SHA, формат и уникальность компонентов на странице.'
          : 'Check access, SHA, format and unique components on this page.'
      }}</small>
      <button v-if="restore" @click="restore()">
        {{ ru ? 'Вернуть прежние привязки' : 'Restore previous mappings' }}
      </button>
      <template v-if="preview">
        <code class="break-all">{{ preview.revision }}</code>
        <div v-for="item in preview.changes" :key="item.id" class="break-all">
          {{ item.layer }} · {{ item.value }}
        </div>
        <button @click="apply">{{ ru ? 'Применить привязки' : 'Apply mappings' }}</button>
      </template>
    </div>
  </details>
</template>
