<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui'
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { activeRoom } from '@/app/collab/rooms'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'

const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const label = computed(() => (ru.value ? 'Сообщение у курсора' : 'Cursor message'))
const open = ref(false),
  draft = ref(''),
  failed = ref(false)
function close() {
  draft.value = ''
  failed.value = false
  open.value = false
}
watch(activeRoom, close, { flush: 'sync' })
function toggle(value: boolean) {
  if (value) open.value = true
  else close()
}
function invite() {
  if (activeRoom.value?.postCursorNote(ru.value ? 'Посмотрите мой экран' : 'Follow my view', true))
    close()
  else failed.value = true
}
function react(mark: string) {
  if (activeRoom.value?.postCursorNote(mark)) close()
  else failed.value = true
}
function send() {
  if (activeRoom.value?.postCursorNote(draft.value)) close()
  else failed.value = true
}
</script>
<template>
  <AppPopoverRoot :open="open" @update:open="toggle">
    <PopoverTrigger as-child>
      <button
        type="button"
        :aria-label="label"
        :aria-expanded="open"
        class="px-1"
        data-test-id="cursor-compose"
      >
        💬
      </button> </PopoverTrigger
    ><PopoverPortal
      ><PopoverContent align="end" :side-offset="6" :collision-padding="8" class="z-50">
        <form
          class="w-60 rounded border border-border bg-panel p-2 text-xs shadow"
          @submit.prevent="send"
          @keydown.stop
          @keydown.esc.prevent="close"
        >
          <div
            class="flex justify-between"
            role="group"
            :aria-label="ru ? 'Реакции на 8 секунд' : 'Reactions for 8 seconds'"
          >
            <button
              v-for="mark in ['👍', '❤️', '👏', '🎉', '🤔', '👀']"
              :key="mark"
              type="button"
              class="p-1 text-base"
              @click="react(mark)"
            >
              {{ mark }}
            </button>
          </div>
          <label
            >{{ label }} · {{ ru ? 'всем в комнате на 8 с' : 'everyone in room for 8s' }}
            <input
              v-model="draft"
              class="block w-full border border-border bg-transparent p-1"
              data-test-id="cursor-input"
              :maxlength="100"
            />
          </label>
          <p v-if="failed" role="alert">
            {{ ru ? 'Наведите курсор на холст' : 'Move the pointer onto the canvas' }}
          </p>
          <button type="submit" :disabled="!draft.trim()">{{ ru ? 'Отправить' : 'Send' }}</button>
          <button
            type="button"
            data-test-id="invite-follow"
            class="mt-2 block text-start"
            @click="invite"
          >
            {{ ru ? 'Пригласить всех к моему курсору' : 'Invite everyone to follow me' }}
          </button>
        </form>
      </PopoverContent></PopoverPortal
    ></AppPopoverRoot
  >
</template>
