<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { APP_BUILD, useAppInfo } from '@/app/runtime/about'
import { openExternalLink, toast } from '@/app/shell/ui'
import { checkForAppUpdate } from '@/app/shell/updater/check'
import { checkWebBuild } from '@/app/shell/updater/check-web'
import { canSelfUpdate } from '@/app/tauri/capabilities'
import SettingsGroup from '@/components/settings/layout/SettingsGroup.vue'
import SettingsRow from '@/components/settings/layout/SettingsRow.vue'
import SettingsSection from '@/components/settings/layout/SettingsSection.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppCopyButton from '@/components/ui/button/AppCopyButton.vue'
import { IS_TAURI, MY_GAMES_CLOUD_URL } from '@/constants'

const info = useAppInfo()
const settings = useMessages('settings')
const updates = useMessages('updates')
const menu = useMessages('menu')
const common = useMessages('common')
const diagnostics = useMessages('diagnostics')
const rows = computed(() => [
  { label: settings.value.appName, value: info.value.name },
  { label: settings.value.appVersion, value: info.value.version },
  { label: settings.value.appBuild, value: APP_BUILD },
  { label: settings.value.appPlatform, value: info.value.platform }
])
const report = computed(() => rows.value.map(({ label, value }) => label + ': ' + value).join('\n'))
const feedback = useTemplateRef<HTMLElement>('feedback')
const checking = ref(false)
const result = ref<'current' | 'available' | 'error' | null>(null)
const status = computed(() => {
  if (result.value === 'current') return updates.value.upToDate
  if (result.value === 'available') return updates.value.webUpdateReady
  if (result.value === 'error') return settings.value.updateCheckError
  return info.value.corporate ? settings.value.corporateDownloads : ''
})
async function check() {
  if (checking.value) return
  checking.value = true
  result.value = null
  try {
    if (!IS_TAURI) result.value = await checkWebBuild()
    else if (info.value.corporate)
      await openExternalLink(
        MY_GAMES_CLOUD_URL + '/downloads?installed=' + encodeURIComponent(info.value.version)
      )
    else await checkForAppUpdate({ messages: updates })
  } catch {
    result.value = 'error'
  } finally {
    checking.value = false
    await nextTick()
    feedback.value?.scrollIntoView({ block: 'nearest' })
  }
}
</script>
<template>
  <SettingsSection data-test-id="settings-about">
    <template #title>{{ settings.aboutApp }}</template>
    <SettingsGroup>
      <SettingsRow v-for="row in rows" :key="row.label" :label="row.label" class="flex-wrap">
        <bdi dir="ltr" class="select-text text-xs text-surface">{{ row.value }}</bdi>
      </SettingsRow>
    </SettingsGroup>
    <div class="flex flex-wrap gap-2">
      <AppCopyButton
        :value="report"
        :label="settings.copyAppInfo"
        :copied-label="common.copied"
        variant="outline"
        @failed="toast.error(diagnostics.copyFailed)"
      />
      <AppButton
        v-if="!IS_TAURI || info.corporate || canSelfUpdate()"
        data-test-id="settings-check-updates"
        :loading="checking"
        variant="outline"
        @click="check"
      >
        <template #leading
          ><icon-lucide-external-link v-if="info.corporate" /><icon-lucide-refresh-cw v-else
        /></template>
        {{ checking ? updates.checking : menu.checkUpdates }}
      </AppButton>
    </div>
    <p v-if="status" ref="feedback" role="status" class="text-xs text-muted">{{ status }}</p>
  </SettingsSection>
</template>
