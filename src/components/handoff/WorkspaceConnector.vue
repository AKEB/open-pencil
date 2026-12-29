<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { staticCatalogue } from '@/app/integrations/mcp/catalogue'
import {
  allowWorkspace,
  authorizedForSession,
  readConnector,
  recheckWorkspace,
  teamOrigins
} from '@/app/integrations/mcp/workspace'

import TeamTemplates from './TeamTemplates.vue'
const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const active = useActiveEditorStoreRef()
const api = computed(() => cloudHandoff(store))
const name = ref(''),
  address = ref(teamOrigins[0] ?? ''),
  access = ref(''),
  failed = ref(false)
const draft = computed(() => {
  try {
    const s = JSON.stringify({
      name: name.value,
      url: address.value + '/mcp',
      access: access.value
    })
    readConnector(s)
    return s
  } catch {
    return ''
  }
})
let revoke: (() => void) | undefined
let sequence = 0
const installed = computed(authorizedForSession)
function stop() {
  sequence++
  revoke?.()
  revoke = undefined
}
watch([active, api, () => store.getStorageBinding()], stop, { flush: 'sync' })
onBeforeUnmount(stop)
const intervalMs = 5000
useIntervalFn(() => {
  if (revoke) void recheckWorkspace()
}, intervalMs)
async function install(content: string, revision: string) {
  const client = api.value
  if (!client || active.value !== store) return
  failed.value = false
  stop()
  const ticket = sequence
  try {
    const release = await allowWorkspace(
      { content, revision },
      async () => {
        const { items } = await client.templates('connector')
        return ticket === sequence && active.value === store && api.value === client ? items : []
      },
      (entry) =>
        window.confirm(
          [
            ru
              ? 'Разрешить агентам профиля отправлять данные этому серверу до выхода из режима разработки?'
              : 'Allow profile agents to send data to this server until you leave Inspect?',
            entry.name,
            entry.url,
            entry.access,
            revision
          ].join('\n')
        )
    )
    if (ticket !== sequence) release?.()
    else revoke = release
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <details
    v-if="api && !staticCatalogue && teamOrigins.length"
    data-test-id="workspace-connector"
    class="grid gap-2"
  >
    <summary>{{ ru ? 'Коннекторы MCP команды' : 'Team MCP connectors' }}</summary>
    <p>
      {{
        ru
          ? 'Только разрешённые адреса без ключей. Доступ действует до смены файла или выхода из режима разработки.'
          : 'Approved endpoints without credentials only. Access ends when changing files or leaving Inspect.'
      }}
    </p>
    <input v-model.trim="name" maxlength="40" placeholder="Orders" />
    <select v-model="address">
      <option v-for="url in teamOrigins" :key="url" :value="url">{{ url }}/mcp</option>
    </select>
    <textarea
      v-model.trim="access"
      maxlength="160"
      :placeholder="ru ? 'Какие данные будут доступны' : 'Requested permissions'"
    />
    <TeamTemplates kind="connector" :ru="ru" :content="draft" @load="install" />
    <button v-if="installed" @click="stop">
      {{ ru ? 'Отозвать доступ' : 'Revoke access' }} · {{ installed.name }}
    </button>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Недоступный адрес или версия. Обновите каталог.'
          : 'Address or version unavailable. Refresh catalogue.'
      }}
    </p>
  </details>
</template>
