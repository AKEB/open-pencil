<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { figPagePicker as picker } from '@/app/document/io/fig-pages/picker'
import AppButton from '@/components/ui/button/AppButton.vue'
import {
  AppDialogRoot,
  AppDialogHeader,
  AppDialogBody,
  AppDialogFooter
} from '@/components/ui/dialog'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'

const files = useMessages('files')
const common = useMessages('common')
const commands = useMessages('commands')
const panels = useMessages('panels')
const selected = ref(new Set<string>())
const query = ref('')
const pages = computed(() => picker.value?.pages ?? [])
const visible = computed(() => {
  const term = query.value.toLocaleLowerCase().trim()
  return pages.value
    .map((page, i) => ({
      id: page.sourceId,
      title: page.name || panels.value.untitled,
      number: i + 1
    }))
    .filter((page) => page.title.toLocaleLowerCase().includes(term))
})
function toggle(id: string, checked: boolean) {
  if (checked) selected.value.add(id)
  else selected.value.delete(id)
}
function toggleAll(checked: boolean) {
  selected.value = new Set(checked ? pages.value.map((p) => p.sourceId) : [])
}
watch(pages, () => {
  query.value = ''
  toggleAll(true)
})
</script>

<template>
  <AppDialogRoot
    v-if="picker"
    :open="true"
    data-test-id="fig-page-picker"
    @update:open="!$event && picker?.cancel()"
  >
    <AppDialogHeader :heading="files.figPageChoice" :description="picker.name" />
    <AppDialogBody :ui="{ body: 'flex min-h-0 flex-col gap-3' }">
      <template v-if="picker.phase === 'choosing'">
        <AppInput
          v-if="pages.length > 6"
          v-model="query"
          type="search"
          :ariaLabel="common.search"
          :placeholder="common.search"
        />
        <div class="flex flex-wrap items-center justify-between gap-1 text-xs">
          <span class="font-medium text-surface" aria-live="polite"
            >{{ panels.pages }} · {{ selected.size }} / {{ pages.length }}</span
          >
          <div class="flex gap-1">
            <AppButton
              size="xs"
              :disabled="selected.size === pages.length"
              @click="toggleAll(true)"
              >{{ commands.selectAll }}</AppButton
            >
            <AppButton size="xs" :disabled="!selected.size" @click="toggleAll(false)">{{
              files.figClearSelection
            }}</AppButton>
          </div>
        </div>
        <div
          class="max-h-[42vh] min-h-0 overflow-y-auto rounded-lg border border-border p-1"
          role="group"
          :aria-label="panels.pages"
        >
          <label
            v-for="page in visible"
            :key="page.id"
            class="flex cursor-pointer items-center gap-3 rounded px-2 py-2 text-xs text-surface hover:bg-hover"
          >
            <AppCheckbox
              :ariaLabel="page.title"
              :model-value="selected.has(page.id)"
              @update:model-value="toggle(page.id, $event)"
            />
            <span class="min-w-0 flex-1 break-words">{{ page.title }}</span>
            <span class="text-2xs tabular-nums text-muted">{{ page.number }}</span>
          </label>
          <p v-if="!visible.length" class="p-4 text-center text-xs text-muted">
            {{ common.noResults }}
          </p>
        </div>
        <p class="text-xs text-muted">{{ files.figPageHint }}</p>
      </template>
      <div v-else role="status" class="flex items-center gap-2 py-4 text-xs text-muted">
        <icon-lucide-loader-circle class="size-4 animate-spin" />
        {{ picker.phase === 'reading' ? files.preparing : files.importing }}
      </div>
    </AppDialogBody>
    <AppDialogFooter>
      <AppButton variant="outline" @click="picker.cancel()">{{ common.cancel }}</AppButton>
      <AppButton
        v-if="picker.phase === 'choosing'"
        data-test-id="fig-import-confirm"
        color="primary"
        variant="solid"
        :disabled="!selected.size"
        @click="picker.submit([...selected])"
        >{{ files.figImportPages }} · {{ selected.size }}</AppButton
      >
    </AppDialogFooter>
  </AppDialogRoot>
</template>
