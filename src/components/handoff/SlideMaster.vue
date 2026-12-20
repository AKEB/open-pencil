<script setup lang="ts">
import { computed, ref } from 'vue'

import { useEditorStore } from '@/app/editor/active-store'
import { deckTheme } from '@/app/editor/handoff/palette'
import { updateMasters } from '@/app/editor/handoff/slide-master'

import TeamTemplates from './TeamTemplates.vue'
const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const theme = ref(''),
  failed = ref(false),
  count = ref<number>()
const valid = computed(() => {
  try {
    return JSON.stringify(deckTheme(theme.value))
  } catch {
    return ''
  }
})
function apply() {
  try {
    count.value = updateMasters(store, valid.value)
    failed.value = false
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <details>
    <summary>{{ ru ? 'Обновить мастер слайдов' : 'Update slide master' }}</summary>
    <p>
      {{
        ru
          ? 'Для презентаций из плана слайдов. Заблокированные слайды пропускаются.'
          : 'For decks created from outlines. Locked slides are skipped.'
      }}
    </p>
    <textarea
      v-model="theme"
      :aria-label="ru ? 'Стиль мастера' : 'Master style'"
      rows="5"
      class="w-full"
      maxlength="512"
      placeholder='{"layout":"cover","size":56,"background":"#102030","foreground":"#ffffff","accent":"#ffddaa","font":"Arial"}'
    />
    <TeamTemplates :ru="ru" :content="valid" kind="brandLayout" @load="theme = $event" />
    <button :disabled="!valid" @click="apply">
      {{ ru ? 'Обновить оформление' : 'Apply master' }}
    </button>
    <span v-if="failed || (!valid && theme)" role="alert">{{
      ru ? 'Проверьте тему и контраст' : 'Check theme and contrast'
    }}</span>
    <span v-else-if="count !== undefined" role="status"
      >{{ ru ? 'Обновлено слайдов' : 'Slides updated' }} {{ count }}</span
    >
  </details>
</template>
