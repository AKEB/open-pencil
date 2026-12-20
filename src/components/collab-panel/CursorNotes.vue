<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { computed, watch, ref } from 'vue'

import { worldToScreen, type ViewportTransform } from '@open-pencil/core/geometry'
import { useLocale } from '@open-pencil/vue/i18n'

import { activeRoom } from '@/app/collab/rooms'
import { follow } from '@/app/presence/registry'
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const ignored = ref(new Set<string>())
watch(activeRoom, () => ignored.value.clear(), { flush: 'sync' })
const { view } = defineProps<{ view: ViewportTransform }>()
const { now, resume, pause } = useNow({ controls: true, interval: 250 })
const invitations = computed(() =>
  (activeRoom.value?.peers.value ?? [])
    .flatMap(({ clientId, name, cursorNote: note, cursor }) => {
      if (!note?.invite || !cursor || cursor.pageId !== note.pageId) return []
      const remaining = note.expires - now.value.getTime()
      const key = clientId + '/' + note.expires
      return remaining > 0 && remaining <= 10000 && !ignored.value.has(key)
        ? [{ key, name, clientId }]
        : []
    })
    .slice(0, 3)
)
function answer(key: string, accept: boolean) {
  const room = activeRoom.value
  const invite = invitations.value.find((item) => item.key === key)
  if (!room || !invite) return
  if (ignored.value.size >= 256) ignored.value.clear()
  ignored.value.add(key)
  if (accept) follow(room.store, { kind: 'person', clientId: invite.clientId })
}
const notes = computed(() => {
  const room = activeRoom.value
  if (!room) return []
  return room.peers.value.flatMap(({ clientId, cursor, cursorNote: note, name }) => {
    if (
      !note ||
      note.invite ||
      !cursor ||
      cursor.pageId !== note.pageId ||
      cursor.pageId !== room.store.state.currentPageId
    )
      return []
    const remaining = note.expires - now.value.getTime()
    if (remaining <= 0 || remaining > 10000) return []
    const point = worldToScreen(view, cursor)
    return [{ clientId, name, text: note.text, x: point.x + 14, y: point.y - 36 }]
  })
})
watch(
  () => activeRoom.value?.peers.value.some((peer) => peer.cursorNote !== undefined),
  (running) => {
    if (running) resume()
    else pause()
  },
  { immediate: true }
)
</script>
<template>
  <div
    v-if="invitations.length"
    class="absolute top-3 left-1/2 z-30 -translate-x-1/2 space-y-1"
    aria-live="polite"
    @pointerdown.stop
    @click.stop
  >
    <div
      v-for="item in invitations"
      :key="item.key"
      data-test-id="review-invitation"
      class="flex items-center gap-3 rounded border border-border bg-panel p-2 text-xs shadow"
    >
      <span class="max-w-52 truncate"
        >{{ item.name }} {{ ru ? 'приглашает к своему курсору' : 'invites you to follow' }}</span
      >
      <button type="button" data-test-id="invite-accept" @click="answer(item.key, true)">
        {{ ru ? 'Перейти' : 'Follow' }}
      </button>
      <button type="button" data-test-id="invite-dismiss" @click="answer(item.key, false)">
        {{ ru ? 'Отклонить' : 'Dismiss' }}
      </button>
    </div>
  </div>
  <div
    v-if="notes.length"
    class="pointer-events-none absolute inset-0 overflow-hidden"
    aria-live="polite"
  >
    <div
      v-for="note in notes"
      :key="note.clientId"
      data-test-id="cursor-note"
      class="absolute max-w-56 rounded bg-black px-2 py-1 text-xs break-words text-white"
      :style="{ left: note.x + 'px', top: note.y + 'px' }"
    >
      <strong>{{ note.name }}</strong> {{ note.text }}
    </div>
  </div>
</template>
