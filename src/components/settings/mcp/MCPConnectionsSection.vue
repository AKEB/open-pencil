<script setup lang="ts">
import { AlertDialogAction, AlertDialogCancel } from 'reka-ui'
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useMessages, useLocale } from '@open-pencil/vue/i18n'

import { mcpConnectionSettings } from '@/app/integrations/mcp'
import {
  catalogue,
  workspaceCatalogue,
  managedCatalogue,
  matchingEntry,
  receipt,
  availableConnection,
  draftFromEntry
} from '@/app/integrations/mcp/catalogue'
import { useMCPConnectionForm } from '@/app/integrations/mcp/settings/form'
import { useMCPConnectionSettings } from '@/app/integrations/mcp/settings/use'
import { useSettingsFormGuard } from '@/app/settings/navigation/use'
import SettingsLink from '@/components/settings/layout/SettingsLink.vue'
import SettingsPage from '@/components/settings/layout/SettingsPage.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppAlertDialogRoot, AppDialogFooter, AppDialogHeader } from '@/components/ui/dialog'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'
import AppActionRow from '@/components/ui/list/AppActionRow.vue'
import PanelDrillIn from '@/components/ui/panel/PanelDrillIn.vue'
import { MCP_CONNECTIONS_DOCS_URL } from '@/constants'

import MCPConnectionEditor from './MCPConnectionEditor.vue'

const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const automation = useMessages('automation')
const common = useMessages('common')
const editing = ref(false)
const tokenDraft = ref('')
const deleteOpen = ref(false)

const settings = useMessages('settings')
const editorElement = useTemplateRef('editorElement')
const form = useMCPConnectionForm(settings, automation)
const { draft, errors: fieldErrors } = form
const connection = useMCPConnectionSettings(draft, tokenDraft, automation)
const { tokenStatus, error, saveResult, clearCredential } = connection
watch(
  () => Boolean(tokenDraft.value.trim() || tokenStatus.value === 'configured'),
  form.setCredentialReady,
  { immediate: true, flush: 'sync' }
)
const dirty = computed(
  () => form.dirty.value || tokenDraft.value.length > 0 || connection.credentialCleared.value
)
const busy = computed(() => connection.busy.value || form.isSubmitting.value)
useSettingsFormGuard(
  {
    dirty,
    busy,
    cancel,
    crumb: {
      parent: () => automation.value.connections,
      title: () =>
        draft.value.id ? automation.value.editConnection : automation.value.addServerConnection
    }
  },
  editing
)
function startAdd() {
  connection.startAdd()
  editing.value = true
}
function fromList(item: (typeof catalogue)[number]) {
  connection.startAdd()
  draft.value = draftFromEntry(item)
  editing.value = true
}
async function startEdit(id: string) {
  if (await connection.startEdit(id)) editing.value = true
}
function cancel() {
  editing.value = false
}
/**
 * The draft and token are cleared once the editor has slid away, so it never shows them emptying;
 * an editor opened again meanwhile has set its own.
 */
function closed() {
  if (!editing.value) connection.cancel()
}
const submit = form.handleSubmit(async () => {
  let approval: string | undefined
  const prior = mcpConnectionSettings.value.connections.find((c) => c.id === draft.value.id)
  if (managedCatalogue && prior && prior.transport.url !== draft.value.url) {
    error.value = ru.value
      ? 'Для другого адреса создайте новое подключение'
      : 'Create a new connection to change endpoint'
    return
  }
  if (managedCatalogue && draft.value.enabled) {
    const entry = matchingEntry(draft.value)
    if (!entry) {
      error.value = ru.value
        ? 'Выберите подключение из каталога'
        : 'Choose a matching catalogue entry'
      return
    }
    if (
      !window.confirm(
        [
          ru.value ? 'Подключить инструменты агента?' : 'Allow agent tools?',
          entry.name,
          entry.url,
          entry.revision,
          entry.access
        ].join('\n')
      )
    )
      return
    approval = receipt(entry)
  }
  if ((await connection.save(approval)) === 'saved') cancel()
})
async function save() {
  if (busy.value) return
  await submit()
  await editorElement.value?.focusInvalid()
}
async function remove() {
  if (await connection.remove()) cancel()
  deleteOpen.value = false
}
</script>

<template>
  <PanelDrillIn :open="editing" @closed="closed">
    <template #detail>
      <MCPConnectionEditor
        ref="editorElement"
        v-model:draft="draft"
        v-model:token="tokenDraft"
        :token-status="tokenStatus"
        :error="error"
        :save-result="saveResult"
        :field-errors="fieldErrors"
        :busy="busy"
        @cancel="cancel"
        @save="save"
        @blur-field="form.blur"
        @remove="deleteOpen = true"
        @clear="clearCredential"
      />
    </template>
    <SettingsPage>
      <div class="flex flex-col gap-6">
        <slot />
        <SettingsSection :aria-busy="busy" data-mcp-connections>
          <template #title>{{ automation.connections }}</template>
          <template #description>
            {{ automation.connectionsDescription }}
            <SettingsLink :href="MCP_CONNECTIONS_DOCS_URL">{{ common.learnMore }}</SettingsLink>
          </template>
          <template #actions>
            <AppButton v-if="!managedCatalogue" variant="outline" :loading="busy" @click="startAdd">
              <template #leading><icon-lucide-plus class="size-3.5" /></template>
              {{ automation.addConnection }}
            </AppButton>
          </template>
          <div v-if="managedCatalogue" class="grid gap-2">
            <strong>{{ ru ? 'Каталог команды' : 'Team catalogue' }}</strong>
            <small>{{
              ru
                ? 'Новые настройки действуют со следующего сеанса агента.'
                : 'Changes apply to new agent sessions.'
            }}</small>
            <small v-if="workspaceCatalogue">{{
              ru
                ? 'Откройте документ Cloud и выберите подключение в Inspect.'
                : 'Open a Cloud document to connect in Inspect.'
            }}</small>
            <small v-else-if="!catalogue.length">{{
              ru ? 'Нет разрешённых подключений' : 'No approved connections'
            }}</small>
            <AppActionRow
              v-for="entry in catalogue"
              :key="entry.url"
              :disabled="busy"
              @click="fromList(entry)"
            >
              {{ entry.name }} · {{ entry.revision }}
              <template #description>{{ entry.url }} · {{ entry.access }}</template>
            </AppActionRow>
          </div>
          <div v-if="mcpConnectionSettings.connections.length" class="flex flex-col gap-1.5">
            <AppActionRow
              v-for="item in mcpConnectionSettings.connections"
              :key="item.id"
              :disabled="busy"
              @click="startEdit(item.id)"
            >
              <template #leading><icon-lucide-plug class="size-3.5" /></template>
              {{ item.name }}
              <template #description>{{ item.transport.url }}</template>
              <template #trailing>
                <span class="text-xs">{{
                  availableConnection(item) ? common.enabled : common.disabled
                }}</span>
                <icon-lucide-chevron-right data-direction="reading" class="size-3.5" />
              </template>
            </AppActionRow>
          </div>
          <AppPlaceholder v-else size="compact" :fill="false" :label="automation.noConnections" />
        </SettingsSection>
      </div>
    </SettingsPage>
  </PanelDrillIn>
  <AppAlertDialogRoot v-model:open="deleteOpen">
    <AppDialogHeader
      :heading="automation.deleteConnection"
      :description="automation.deleteConnectionDescription"
      :show-close="false"
    />
    <AppDialogFooter>
      <AlertDialogCancel as-child>
        <AppButton>{{ common.cancel }}</AppButton>
      </AlertDialogCancel>
      <AlertDialogAction as-child>
        <AppButton color="error" variant="solid" :loading="busy" @click="remove">
          {{ automation.deleteConnection }}
        </AppButton>
      </AlertDialogAction>
    </AppDialogFooter>
  </AppAlertDialogRoot>
</template>
