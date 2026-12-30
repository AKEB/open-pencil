<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { compact } from 'es-toolkit'
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useLocale, useMessages } from '@open-pencil/vue/i18n'
import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import WorkshopClock from './WorkshopClock.vue'
import WorkshopMusic from './WorkshopMusic.vue'

const collaboration = useMessages('collaboration')
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const store = useEditorStore()
const session = computed(() => cloudHandoff(store))
type Result = Awaited<ReturnType<NonNullable<ReturnType<typeof cloudHandoff>>['poll']>>
const data = ref<Result>()
const poll = computed(() => data.value?.poll)
const dialog = useTemplateRef('dialog')
const open = ref(false),
  loading = ref(false),
  failed = ref(false)
const presenter = ref('')
const question = ref(''),
  choices = ref(''),
  seconds = ref(300),
  quota = ref(1)
useOverlayOpen(open)
let request = 0
function reset() {
  request++
  data.value = undefined
  presenter.value = ''
  question.value = ''
  choices.value = ''
  loading.value = false
  open.value = false
  dialog.value?.close()
}
watch(() => store.getStorageBinding(), reset)
async function refresh(command?: Record<string, unknown>) {
  if (!open.value || !session.value || loading.value) return
  const job = ++request
  loading.value = true
  try {
    const response = await session.value.poll(command)
    if (job !== request) return
    if (command?.action === 'delegate') presenter.value = ''
    data.value = response
    failed.value = false
  } catch {
    if (job === request) {
      failed.value = true
      data.value = undefined
    }
  } finally {
    if (job === request) loading.value = false
  }
}
function start() {
  if (
    poll.value &&
    !window.confirm(ru.value ? 'Заменить результаты прошлого опроса?' : 'Replace previous results?')
  )
    return
  void refresh({
    action: 'start',
    question: question.value,
    choices: compact(choices.value.split('\n').map((s) => s.trim())),
    quota: quota.value,
    seconds: seconds.value,
    previous: poll.value?.id ?? null
  })
}
useIntervalFn(() => {
  if (open.value && !document.hidden) void refresh()
}, 5000)
function showPoll() {
  open.value = true
  dialog.value?.showModal()
  void refresh()
}
</script>
<template>
  <IconButton
    :label="collaboration.meetingTools"
    aria-haspopup="dialog"
    data-test-id="session-poll"
    @click="showPoll"
  >
    <icon-lucide-users-round class="size-4" aria-hidden="true" />
  </IconButton>
  <Teleport to="body">
    <dialog
      ref="dialog"
      :aria-label="collaboration.meetingTools"
      class="m-auto w-96 max-w-full rounded-xl bg-panel p-5 text-sm text-surface backdrop:bg-black/30"
      @close="reset"
      @keydown.stop
    >
      <div class="grid gap-3">
        <header class="flex justify-between">
          <strong>{{ collaboration.meetingTools }}</strong>
          <button @click="reset">{{ ru ? 'Закрыть' : 'Close' }}</button>
        </header>
        <WorkshopClock v-if="open" :ru="ru" />
        <WorkshopMusic v-if="open" :ru="ru" />
        <strong>{{ ru ? 'Опрос команды' : 'Team poll' }}</strong>
        <span v-if="failed" role="alert">{{
          ru ? 'Проверьте доступ и параметры опроса.' : 'Check access and poll settings.'
        }}</span>
        <template v-if="poll">
          <strong class="break-words">{{ poll.question }}</strong>
          <span
            >{{ poll.remaining }} {{ ru ? 'с · осталось голосов' : 's · votes left' }}
            {{ poll.quota - poll.mine.length }}</span
          >
          <span v-if="poll.remaining">{{
            ru ? 'Итоги появятся после завершения голосования' : 'Results appear when voting ends'
          }}</span>
          <button
            v-for="(choice, i) in poll.choices"
            :key="i"
            :disabled="
              !poll.remaining || loading || poll.mine.includes(i) || poll.quota <= poll.mine.length
            "
            class="flex justify-between gap-2 rounded border border-border p-2"
            @click="refresh({ action: 'vote', id: poll.id, choice: i })"
          >
            <span class="break-all">{{ poll.mine.includes(i) ? '✓ ' : '' }}{{ choice }}</span
            ><strong v-if="!poll.remaining">{{ poll.totals[i] }}</strong>
          </button>
          <button
            v-if="(data?.mayStop ?? data?.manage) && poll.remaining"
            :disabled="loading"
            @click="refresh({ action: 'stop', id: poll.id })"
          >
            {{ ru ? 'Завершить' : 'End poll' }}
          </button>
          <form
            v-if="data?.manage && data.control && poll.remaining"
            class="grid gap-2"
            @submit.prevent="
              refresh({ action: 'delegate', id: poll.id, control: data.control, email: presenter })
            "
          >
            <label
              >{{ ru ? 'Почта докладчика из команды' : 'Presenter’s team email'
              }}<input
                v-model.trim="presenter"
                type="email"
                required
                maxlength="254"
                class="w-full rounded border p-1"
            /></label>
            <button :disabled="loading">
              {{ ru ? 'Передать право завершить опрос' : 'Delegate closing this poll' }}
            </button>
            <button
              v-if="data.delegated"
              type="button"
              :disabled="loading"
              @click="
                refresh({ action: 'delegate', id: poll.id, control: data.control, email: null })
              "
            >
              {{ ru ? 'Вернуть управление' : 'Take back control' }}
            </button>
          </form>
        </template>
        <span v-else-if="data && !data.manage">{{
          ru ? 'Опрос ещё не начался' : 'Waiting for a poll'
        }}</span>
        <details v-if="data?.manage && data.history?.length">
          <summary>{{ ru ? 'Итоги прошлых опросов' : 'Past poll results' }}</summary>
          <article
            v-for="item in data.history"
            :key="item.id"
            class="grid gap-1 border-b border-border py-2"
          >
            <time :datetime="item.endedAt">{{
              new Date(item.endedAt).toLocaleString(ru ? 'ru' : 'en')
            }}</time>
            <strong class="break-words">{{ item.question }}</strong>
            <div v-for="(option, i) in item.choices" :key="i" class="flex justify-between gap-2">
              <span class="break-all">{{ option }}</span><strong>{{ item.totals[i] }}</strong>
            </div>
          </article>
        </details>
        <form v-if="data?.manage && !poll?.remaining" class="grid gap-2" @submit.prevent="start">
          <label
            >{{ ru ? 'Вопрос' : 'Question'
            }}<input
              v-model="question"
              class="w-full border border-border p-1"
              required
              maxlength="160"
          /></label>
          <label
            >{{ ru ? 'Варианты по одному в строке' : 'One option per line'
            }}<textarea
              v-model="choices"
              class="w-full border border-border p-1"
              rows="4"
              required
              maxlength="2000"
            />
          </label>
          <label
            >{{ ru ? 'Голосов на человека' : 'Votes per person' }}
            <AppNumberInput v-model="quota" min="1" max="5" required
          /></label>
          <label
            >{{ ru ? 'Время в секундах' : 'Time in seconds' }}
            <AppNumberInput v-model="seconds" min="30" max="7200" required
          /></label>
          <button class="rounded bg-accent p-2 text-white" :disabled="loading">
            {{ ru ? 'Начать' : 'Start poll' }}
          </button>
        </form>
      </div>
    </dialog>
  </Teleport>
</template>
