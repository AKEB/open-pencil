<script setup lang="ts">
import * as v from 'valibot'
import { computed, onBeforeUnmount, ref } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { openCloudDocumentLink } from '@/app/cloud/documents/link'
import { cloudServerFetch } from '@/app/cloud/sessions/connection'
import type { cloudShareTarget } from '@/app/cloud/sharing/document'
import { openWorkspaceMembers } from '@/app/cloud/workspaces/manage'

const { target } = defineProps<{ target: NonNullable<ReturnType<typeof cloudShareTarget>> }>()
const emit = defineEmits<{ changed: [] }>()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const idSchema = v.pipe(v.string(), v.uuid())
const itemSchema = v.object({ id: idSchema, name: v.string(), parentId: v.nullable(idSchema) })
const stateSchema = v.object({
  workspaceId: idSchema,
  parentId: v.nullable(idSchema),
  folderId: v.nullable(idSchema),
  owner: v.boolean(),
  mode: v.picklist(['inherit', 'password', 'disabled']),
  revision: v.nullable(idSchema),
  teams: v.array(v.object({ ...itemSchema.entries, ownerId: v.string() })),
  folders: v.array(itemSchema),
  files: v.array(v.object({ id: idSchema, name: v.string(), folderId: idSchema }))
})
type State = v.InferOutput<typeof stateSchema>
const data = ref<State>()
const busy = ref(false),
  error = ref(false),
  folder = ref(''),
  name = ref(''),
  org = ref(''),
  mode = ref<State['mode']>('inherit')
const origin = new URL(target.discovery.apiURL).origin
const studioRequestTimeoutMs = 12_000
const endpoint = target.discovery.apiURL + '/v1/documents/' + target.documentId + '/studio'
const request = cloudServerFetch(target.server.id)
const life = new AbortController()
onBeforeUnmount(() => life.abort())
async function load(action?: object) {
  if (busy.value) return
  busy.value = true
  error.value = false
  const signal = AbortSignal.any([life.signal, AbortSignal.timeout(studioRequestTimeoutMs)])
  const options = { signal, cache: 'no-store', redirect: 'error' } as const
  try {
    if (action) {
      const response = await request(endpoint, {
        ...options,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: data.value?.revision, action })
      })
      if (!response.ok) throw new Error('Cannot update workspace')
      emit('changed')
    }
    const response = await request(endpoint, options)
    if (!response.ok) throw new Error('Unavailable')
    const next = v.parse(stateSchema, await response.json())
    data.value = next
    mode.value = next.mode
    org.value = next.parentId ?? ''
    folder.value = next.folderId ?? ''
    name.value = ''
    destination.value = ''
    confirmation.value = ''
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
const group = computed(() => data.value?.parentId ?? data.value?.workspaceId)
const members = computed(
  () => data.value?.teams.filter((t) => t.id === group.value || t.parentId === group.value) ?? []
)
const destinations = computed(() =>
  members.value.filter(
    (t) =>
      t.ownerId !== data.value?.teams.find((item) => item.id === data.value?.workspaceId)?.ownerId
  )
)
const destination = ref('')
const selected = computed(() => destinations.value.find((t) => t.id === destination.value))
const confirmation = ref('')
const projectName = computed(() => data.value?.folders.find((f) => f.id === folder.value)?.name)
const paths = computed(() => {
  const folders = data.value?.folders ?? []
  const lookup = new Map(folders.map((t) => [t.id, t]))
  return folders
    .map((t) => {
      const parts = [t.name]
      let key = t.parentId
      while (key && parts.length <= folders.length) {
        const parent = lookup.get(key)
        if (!parent) break
        parts.unshift(parent.name)
        key = parent.parentId
      }
      return { id: t.id, path: parts.join(' / ') }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
})
function show(event: Event) {
  if ((event.target as HTMLDetailsElement).open) void load()
}
</script>
<template>
  <details data-test-id="studio-teams" @toggle="show">
    <summary>{{ ru ? 'Организация и папки' : 'Organisation and folders' }}</summary>
    <p v-if="error" role="alert">
      {{
        ru
          ? 'Проверьте права, политику и состав папки.'
          : 'Check permissions, policy and folder contents.'
      }}
      <button type="button" @click="load()">{{ ru ? 'Обновить' : 'Reload' }}</button>
    </p>
    <fieldset v-if="data" :disabled="busy" class="grid gap-2 text-xs">
      <strong>{{ ru ? 'Участники команд' : 'Team members' }}</strong>
      <button
        v-for="team in members"
        :key="team.id"
        type="button"
        @click="openWorkspaceMembers(target.server.id, team.id)"
      >
        {{ team.name }}
      </button>
      <template v-if="data.owner">
        <label
          >{{ ru ? 'Головная команда' : 'Parent workspace' }}
          <select v-model="org">
            <option value="">{{ ru ? 'Самостоятельная команда' : 'Independent workspace' }}</option>
            <option
              v-for="t in data.teams.filter((t) => !t.parentId && t.id !== data?.workspaceId)"
              :key="t.id"
              :value="t.id"
            >
              {{ t.name }}
            </option>
          </select></label
        >
        <button
          type="button"
          :disabled="org === (data.parentId ?? '')"
          @click="load({ type: 'join', parentId: org || null })"
        >
          {{ ru ? 'Изменить организацию' : 'Change organisation' }}
        </button>
        <label
          >{{ ru ? 'Ссылки команды и её подразделений' : 'Links for this workspace and its teams' }}
          <select v-model="mode">
            <option value="inherit">{{ ru ? 'Наследовать' : 'Inherit' }}</option>
            <option value="disabled">{{ ru ? 'Отключить' : 'Disable' }}</option>
            <option value="password">{{ ru ? 'Требовать пароль' : 'Require password' }}</option>
          </select></label
        >
        <p>
          {{
            ru
              ? 'Действует самое строгое правило. При снятии запрета старые ссылки могут открыться снова.'
              : 'The strictest rule applies. Removing a restriction can reactivate old links.'
          }}
        </p>
        <button
          type="button"
          :disabled="mode === data.mode"
          @click="load({ type: 'policy', mode })"
        >
          {{ ru ? 'Сохранить правило' : 'Save policy' }}
        </button>
      </template>
      <label
        >{{ ru ? 'Папка' : 'Folder' }}
        <select v-model="folder" class="max-w-full">
          <option value="">{{ ru ? 'Без папки' : 'No folder' }}</option>
          <option v-for="entry in paths" :key="entry.id" :value="entry.id">{{ entry.path }}</option>
        </select></label
      >
      <button
        type="button"
        :disabled="folder === (data.folderId ?? '')"
        @click="load({ type: 'file', folderId: folder || null })"
      >
        {{ ru ? 'Переместить текущий файл' : 'Move current file' }}
      </button>
      <button
        v-for="f in data.files.filter((f) => f.folderId === folder)"
        :key="f.id"
        type="button"
        :disabled="f.id === target.documentId"
        @click="
          openCloudDocumentLink({
            documentId: f.id,
            server: origin,
            versionId: null
          })
        "
      >
        {{ f.name }}
      </button>
      <input
        v-model.trim="name"
        maxlength="100"
        :placeholder="ru ? 'Название папки' : 'Folder name'"
      />
      <button
        type="button"
        :disabled="!name"
        @click="load({ type: 'folder', name, parentId: folder || null })"
      >
        {{ ru ? 'Создать внутри' : 'Create inside' }}
      </button>
      <button
        v-if="folder"
        type="button"
        :disabled="!name"
        @click="load({ type: 'rename', id: folder, name })"
      >
        {{ ru ? 'Переименовать' : 'Rename' }}
      </button>
      <button v-if="folder" type="button" @click="load({ type: 'remove', id: folder })">
        {{ ru ? 'Удалить пустую папку' : 'Remove empty folder' }}
      </button>
      <details v-if="folder && data.owner && destinations.length">
        <summary>
          {{ ru ? 'Передать проект другой команде' : 'Transfer project to another team' }}
        </summary>
        <label
          >{{ ru ? 'Новый владелец и команда' : 'New owner and team' }}
          <select v-model="destination">
            <option value="">—</option>
            <option v-for="team in destinations" :key="team.id" :value="team.id">
              {{ team.name }} · {{ team.ownerId }}
            </option>
          </select></label
        >
        <p>
          {{
            ru
              ? 'Все файлы и подпапки с историей и комментариями станут доступны участникам новой команды. Персональные доступы, ссылки и показы будут отозваны. Для передачи введите название папки.'
              : 'All files and subfolders including history and comments will be available to the destination team. Individual grants, links and presentations will be revoked. Type the folder name to transfer.'
          }}
        </p>
        <input v-model="confirmation" :placeholder="projectName" />
        <button
          type="button"
          :disabled="!selected || confirmation !== projectName"
          @click="
            selected &&
            load({ type: 'transfer', id: folder, target: selected.id, ownerId: selected.ownerId })
          "
        >
          {{ ru ? 'Передать проект' : 'Transfer project' }}
        </button>
      </details>
    </fieldset>
  </details>
</template>
