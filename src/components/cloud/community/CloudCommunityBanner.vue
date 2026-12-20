<script setup lang="ts">
import { computed } from 'vue'

import { useMessages, useLocale } from '@open-pencil/vue/i18n'

import { cloudCommunityTabs } from '@/app/cloud/community/link'
import { openSaveTo } from '@/app/storage/save-to/session'
import { activeTab } from '@/app/tabs'
import AppBanner from '@/components/ui/feedback/AppBanner.vue'

/**
 * Says the tab in front is a community gallery example, open read-only, while it is shown, and
 * offers Save to for a copy the visitor can edit, signing in first when there is nowhere to save
 * yet. The tab becomes that copy (`cloudCommunityTabs`).
 */
const t = useMessages('cloud/editor')
const store = computed(() => {
  const shown = activeTab.value?.store
  return shown && cloudCommunityTabs.value.has(shown) ? shown : null
})
const { locale } = useLocale()
const publisher = computed(
  () => store.value && cloudCommunityTabs.value.get(store.value)?.publisher
)
const notice = computed(() => store.value && cloudCommunityTabs.value.get(store.value)?.notice)
</script>

<template>
  <AppBanner v-if="store" @action="openSaveTo(store, { exceptPublic: true })">
    <span class="inline-flex items-center gap-1.5">
      <icon-lucide-eye class="size-3.5 shrink-0" />
      {{ t.communityBanner }}
      <strong v-if="publisher"
        >{{ locale === 'ru' ? 'Издатель в Cloud' : 'Cloud publisher' }} ·
        <bdi>{{ publisher }}</bdi></strong
      >
      <bdi
        v-if="notice"
        class="max-h-20 max-w-[50vw] overflow-auto text-start whitespace-pre-wrap break-words"
        tabindex="0"
        >{{ notice }}</bdi
      >
    </span>
    <template #action>{{ t.communitySaveCopy }}</template>
  </AppBanner>
</template>
