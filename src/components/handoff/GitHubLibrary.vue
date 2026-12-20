<script setup lang="ts">
import { onScopeDispose, ref, shallowRef, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'

import { useEditorStore } from '@/app/editor/active-store'
import { personalLibraries } from '@/app/editor/handoff/github-library'
import { companyMappings } from '@/app/editor/handoff/mapping'

defineProps<{ ru: boolean }>()
const editor = useEditorStore()
const client = personalLibraries()
const publicOnly = ref(false)
const org = ref(''),
  secret = ref<HTMLInputElement>(),
  active = ref(''),
  orgs = ref<string[]>([])
const page = ref(1),
  repos = ref<string[]>([]),
  more = ref(false),
  repo = ref('')
const commit = ref(''),
  path = ref('mglabs.json')
const error = ref(false),
  busy = ref(false)
const preview = shallowRef<{ json: string; items: ReturnType<typeof companyMappings> }>()
let serial = 0
function reset() {
  serial++
  preview.value = undefined
  busy.value = false
  error.value = false
}
function close() {
  reset()
  client.clear()
  if (secret.value) secret.value.value = ''
  org.value = ''
  active.value = ''
  orgs.value = []
  repos.value = []
  repo.value = ''
  more.value = false
  commit.value = ''
  path.value = 'mglabs.json'
}
watch([() => editor.graph, () => editor.state.currentPageId], close, { flush: 'sync' })
watch([repo, commit, path, () => editor.state.sceneVersion], reset, { flush: 'sync' })
onScopeDispose(close)
async function show(key: string, n = 1) {
  reset()
  active.value = key
  page.value = n
  repos.value = []
  more.value = false
  repo.value = ''
  commit.value = ''
  if (!key) return
  const job = ++serial
  busy.value = true
  try {
    const list = await client.list(key, n)
    if (serial !== job) return
    repos.value = list.names
    more.value = list.more
  } catch {
    if (serial === job) {
      error.value = true
      orgs.value = client.names()
      if (!orgs.value.includes(key)) active.value = ''
    }
  } finally {
    if (serial === job) busy.value = false
  }
}
function connect() {
  const token = secret.value?.value.trim() ?? ''
  if (secret.value) secret.value.value = ''
  try {
    const key = publicOnly.value
      ? client.connectPublic(org.value.trim())
      : client.connect(org.value.trim(), token)
    org.value = ''
    orgs.value = client.names()
    void show(key)
  } catch {
    error.value = true
  }
}
function disconnect() {
  client.disconnect(active.value)
  orgs.value = client.names()
  void show('')
}
async function load(apply = false) {
  const job = ++serial
  const pending = preview.value
  preview.value = undefined
  error.value = false
  busy.value = true
  try {
    const text = await client.read(active.value, repo.value, page.value, commit.value, path.value)
    if (job !== serial) return
    const items = companyMappings(editor.graph, editor.state.currentPageId, text)
    if (!apply) preview.value = { json: text, items }
    else {
      if (pending?.json !== text || !handoffProfile(editor.state).annotate)
        throw new Error('Changed during review')
      editor.writeHandoff(items)
    }
  } catch {
    if (serial === job) {
      if (!client.names().includes(active.value)) disconnect()
      error.value = true
    }
  } finally {
    if (serial === job) busy.value = false
  }
}
</script>
<template>
  <details
    data-test-id="github-library"
    class="min-w-0"
    @toggle="!($event.target as HTMLDetailsElement).open && close()"
  >
    <summary>GitHub</summary>
    <div class="grid grid-cols-1 gap-2">
      <small>{{
        ru
          ? 'Только личный токен с доступом на чтение выбранных репозиториев. Хранится в памяти этой панели до закрытия.'
          : 'Use a fine-grained personal token with read access to selected repositories. Kept in memory until this panel closes.'
      }}</small>
      <label
        >{{ ru ? 'Организация' : 'Organization'
        }}<input class="w-full" v-model="org" autocomplete="off"
      /></label>
      <label
        ><input type="checkbox" v-model="publicOnly" />{{
          ru ? 'Только публичные репозитории без токена' : 'Public repositories without a token'
        }}</label
      >
      <input
        v-if="!publicOnly"
        ref="secret"
        type="password"
        aria-label="GitHub token"
        placeholder="github_pat_…"
        autocomplete="off"
      />
      <button :disabled="!org.trim() || busy" @click="connect">
        {{ ru ? 'Подключить организацию' : 'Connect organization' }}
      </button>
      <button
        v-for="item in orgs"
        :key="item"
        :aria-pressed="active === item"
        class="break-all aria-pressed:font-bold"
        @click="show(item)"
      >
        {{ item }}
      </button>
      <template v-if="active">
        <button @click="disconnect">{{ ru ? 'Отключить' : 'Disconnect' }} {{ active }}</button>
        <select aria-label="GitHub repository" class="w-full" v-model="repo">
          <option value="">{{ ru ? 'Выберите репозиторий' : 'Choose repository' }}</option>
          <option v-for="name in repos" :key="name" :value="name">{{ name }}</option>
        </select>
        <button v-if="page > 1" @click="show(active, page - 1)">
          {{ ru ? 'Назад' : 'Previous' }}
        </button>
        <button v-if="more" @click="show(active, page + 1)">{{ ru ? 'Далее' : 'Next' }}</button>
        <input v-model.trim="commit" aria-label="GitHub commit" placeholder="Commit SHA" />
        <input v-model.trim="path" aria-label="GitHub JSON" />
        <button :disabled="!repo || !commit || busy" @click="load()">
          {{ ru ? 'Проверить GitHub' : 'Review GitHub' }}
        </button>
        <template v-if="preview">
          <code class="break-all">{{ active }} / {{ repo }} · {{ commit }}</code>
          <div v-for="entry in preview.items" :key="entry.id" class="break-all">
            {{ entry.layer }} · {{ entry.value }}
          </div>
          <button @click="load(true)">
            {{ ru ? 'Применить привязки GitHub' : 'Apply GitHub mappings' }}
          </button>
        </template>
      </template>
      <small v-if="error" role="alert">{{
        ru
          ? 'Проверьте доступ, организацию, ревизию и содержимое.'
          : 'Check access, organization, commit and contents.'
      }}</small>
    </div>
  </details>
</template>
