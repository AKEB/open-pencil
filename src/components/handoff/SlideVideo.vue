<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { clipId, playerURL } from '@/app/editor/handoff/youtube'
const { ru, editable, video } = defineProps<{ ru: boolean; editable: boolean; video?: string }>()
defineEmits<{ save: [id: string] }>()
const link = ref('')
watch(
  () => video,
  () => {
    link.value = playerURL(video) ?? ''
  },
  { immediate: true }
)
const valid = computed(() => clipId(link.value.trim()))
</script>
<template>
  <div class="flex flex-col gap-1">
    <label
      >{{ ru ? 'Ссылка YouTube' : 'YouTube URL' }}
      <input
        v-model="link"
        :disabled="!editable"
        class="w-full"
        type="url"
        placeholder="https://youtu.be/…"
      />
    </label>
    <small>{{
      ru
        ? 'Только при показе с согласия зрителя. В автономный файл не входит.'
        : 'Loads only on request during the show. Excluded from offline slides.'
    }}</small>
    <button
      v-if="editable"
      :disabled="!valid || valid === video"
      @click="valid && $emit('save', valid)"
    >
      {{ ru ? 'Прикрепить видео' : 'Attach video' }}
    </button>
    <button v-if="editable && video" @click="$emit('save', '')">
      {{ ru ? 'Убрать видео' : 'Remove video' }}
    </button>
  </div>
</template>
