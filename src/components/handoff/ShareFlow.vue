<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { counters } from '@/app/editor/handoff/counters'
import { offlineHTML, browserMedia } from '@/app/editor/handoff/offline'
import { presentation, offlineStateLimit } from '@/app/editor/handoff/presentation'

const { start: inputStart, ru: inputRu } = defineProps<{ start: string; ru: boolean }>()
const store = useEditorStore()
const remote = computed(() => cloudHandoff(store))
const includeTables = ref(false)
const counterLimits = ref<Record<string, string>>({})
const available = computed(() => {
  void store.state.sceneVersion
  return counters(store.graph, store.state.currentPageId)
})
watch(
  () => [inputStart, store.state.currentPageId],
  () => {
    counterLimits.value = {}
  }
)
const includeMedia = ref(false)
const hours = ref(24)
const transfer = ref<AbortController>()
const link = ref(''),
  password = ref(''),
  guest = ref(''),
  result = ref('')
const roster = ref<string[]>([])
async function changeGuest(remove: boolean, drop?: string) {
  const client = remote.value
  if (!client || busy.value || !link.value) return
  busy.value = true
  try {
    const ids = remove
      ? roster.value.filter((id) => drop && id !== drop)
      : guest.value.split(',').map((id) => id.trim())
    const credential = remove ? undefined : password.value || undefined
    password.value = ''
    await client.setGuest(link.value, ids.join(',') || null, credential, roster.value)
    roster.value = ids
    result.value = inputRu ? 'Настройки обновлены' : 'Settings updated'
    guest.value = ids.join(', ')
  } catch {
    result.value = inputRu
      ? 'Проверьте права, политику гостей и срок ссылки.'
      : 'Check permissions, guest policy and link expiry.'
  } finally {
    busy.value = false
  }
}
const busy = ref(false),
  status = ref('')
async function current() {
  const cloud = remote.value
  if (!cloud || busy.value) return
  busy.value = true
  link.value = ''
  guest.value = ''
  result.value = ''
  try {
    const active = await cloud.currentPresentation()
    if (!active) {
      status.value = inputRu ? 'Нет активной ссылки' : 'No active link'
      return
    }
    link.value = active.link
    roster.value = active.guestId?.split(',') ?? []
    guest.value = roster.value.join(', ')
    status.value = active.link
    result.value =
      (inputRu ? 'Действует до ' : 'Expires ') +
      new Date(active.expires).toLocaleString(inputRu ? 'ru' : 'en')
  } catch {
    status.value = inputRu ? 'Не удалось проверить ссылку' : 'Unable to check the current link'
  } finally {
    busy.value = false
  }
}
async function revoke() {
  const cloud = remote.value
  if (
    cloud &&
    window.confirm(inputRu ? 'Отозвать текущую ссылку документа?' : 'Revoke current document link?')
  ) {
    await cloud.revokePresentation(link.value)
    link.value = ''
    result.value = ''
    status.value = inputRu ? 'Ссылка отозвана' : 'Link revoked'
  }
}
function exportLimits(html: boolean) {
  const limits = new Map<string, number>()
  const bounds: string[] = []
  if (html)
    for (const counter of available.value) {
      const raw = counterLimits.value[counter.id]
      if (!raw) continue
      const value = Number(raw)
      if (!Number.isSafeInteger(value) || value < counter.initial) {
        status.value =
          (inputRu ? 'Укажите целое число от ' : 'Enter a whole number of at least ') +
          counter.initial
        return
      }
      limits.set(counter.id, value)
      bounds.push(counter.name + ' ≤ ' + value)
    }

  return { limits, bounds }
}
function playbackDetails(approximations: string[]) {
  let summary = ''
  if (approximations.length) {
    summary += inputRu
      ? '\nИзменения анимации при показе (instant — без движения, dissolve — затухание, duration — до 2 с)'
      : '\nPlayback changes (instant, dissolve, or duration capped at 2 s)'
    summary += '\n' + approximations.join('\n')
  }
  if (includeTables.value)
    summary += inputRu
      ? '\nПолучатель получит все строки таблиц.'
      : '\nRecipients get all table rows.'
  return summary
}
function mediaSummary(missing: string[]) {
  const bound = inputRu ? '\nЛимит динамических состояний — ' : '\nDynamic state limit — '
  const message = inputRu ? '\nЭтот браузер не поддерживает ' : '\nUnsupported in this browser — '
  return bound + offlineStateLimit + (missing.length ? message + missing.join(', ') : '')
}
async function run(mode: 'html' | 'publish' | 'revoke') {
  busy.value = true
  status.value = ''
  const cloud = remote.value
  try {
    if (mode === 'revoke') return await revoke()
    const options = exportLimits(mode === 'html')
    if (!options) return
    const { bounds, limits } = options
    const { slides, names, skipped, omissions, approximations } = await presentation(
      store,
      inputStart,
      mode === 'html',
      includeMedia.value,
      includeTables.value,
      limits
    )
    function summaryText() {
      const explanations: Record<string, string> = inputRu
        ? {
            table: 'таблица отключена',
            trigger: 'событие не поддерживается',
            empty: 'нет действий',
            clipped: 'за границей кадра',
            media: 'медиа отключено или формат не поддерживается',
            logic: 'ошибка условия',
            navigation: 'неподдерживаемый переход',
            target: 'цель недоступна',
            limit: 'превышен лимит состояний'
          }
        : {
            table: 'table excluded',
            trigger: 'unsupported event',
            empty: 'no actions',
            clipped: 'outside frame',
            media: 'media excluded or unsupported omitted',
            logic: 'logic error',
            navigation: 'unsupported navigation',
            target: 'unavailable destination',
            limit: 'state limit exceeded'
          }
      return (
        names.join(' → ') +
        (inputRu ? '\nПропущено взаимодействий: ' : '\nSkipped interactions: ') +
        skipped +
        omissions
          .map(
            (o) =>
              '\n' + o.screen + ' / ' + o.layer + ' · ' + o.trigger + ' · ' + explanations[o.reason]
          )
          .join('')
      )
    }
    let summary = summaryText()
    if (mode === 'html') {
      summary += mediaSummary(browserMedia(slides))
    }
    if (bounds.length) summary += '\n' + bounds.join('\n')
    summary += playbackDetails(approximations)
    includeTables.value = false
    if (mode === 'html' && omissions.some((o) => o.reason === 'limit')) {
      status.value = inputRu
        ? 'Превышен лимит динамических состояний (' +
          offlineStateLimit +
          '). Сократите сценарий перед выгрузкой.'
        : 'Too many states. Shorten the flow before exporting.'
      return
    }
    if (mode === 'publish' && omissions.some((o) => o.reason === 'limit')) {
      status.value = inputRu
        ? 'Больше 100 состояний. Сократите сценарий перед публикацией.'
        : 'More than 100 states. Shorten the flow before publishing.'
      return
    }
    if (mode === 'html') {
      if (
        window.confirm(
          summary + (inputRu ? '\nСкачать автономный HTML?' : '\nDownload offline HTML?')
        )
      )
        downloadBlob(new TextEncoder().encode(offlineHTML(slides)), 'prototype.html', 'text/html')
      return
    }
    if (
      cloud &&
      window.confirm(
        summary +
          (inputRu
            ? '\nЗаменить ссылку? Участники пространства со ссылкой смогут смотреть ' +
              hours.value +
              ' ч.'
            : '\nReplace link? Workspace members with the link can view for ' + hours.value + ' h.')
      )
    ) {
      transfer.value = new AbortController()
      status.value = await cloud.publish(slides, transfer.value.signal, hours.value)
      link.value = status.value
      roster.value = []
      result.value = ''
      guest.value = ''
    }
  } catch (err) {
    handleFailure(mode, err)
  } finally {
    transfer.value = undefined
    busy.value = false
  }
}
function handleFailure(mode: string, err: unknown) {
  if (transfer.value?.signal.aborted) {
    status.value = inputRu
      ? 'Передача прервана. Проверьте состояние ссылки.'
      : 'Transfer interrupted. Check link status.'
    return
  }
  if (err instanceof Error && err.message === 'Presentation exceeds 24 MiB') {
    status.value = inputRu
      ? 'Пакет больше 24 МиБ. Уменьшите изображения или сократите сценарий.'
      : 'Over 24 MiB. Reduce images or shorten the flow.'
    return
  }
  if (mode === 'revoke') {
    link.value = ''
    status.value = inputRu
      ? 'Не удалось отозвать. Проверьте текущую ссылку.'
      : 'Revocation failed. Check the current link.'
    return
  }
  status.value = inputRu
    ? 'Не удалось выполнить действие. Проверьте права и размер сценария.'
    : 'Check permissions and presentation size.'
}
</script>
<template>
  <details>
    <summary class="cursor-pointer">{{ ru ? 'Передать сценарий' : 'Share flow' }}</summary>
    <div class="grid grid-cols-1 gap-2 py-2">
      <button v-if="transfer" @click="transfer.abort()">
        {{ ru ? 'Прервать передачу' : 'Cancel transfer' }}
      </button>
      <p class="text-muted">
        {{
          ru
            ? 'Клик, жест, клавиша, таймер, условия и переменные. Cloud до 100 состояний. HTML до 96 МиБ изображений и медиа и 80 динамических шагов. Диалоги и прокрутка по шагам доступны в обоих режимах. Затухание доступно в HTML.'
            : 'Clicks, swipes, keys, timers, conditions and variables. Cloud up to 100 states. HTML up to 96 MiB of images and media and 80 dynamic steps. Both support dialogs and paged scrolling. Fades are available in HTML.'
        }}
      </p>
      <label
        ><input
          type="checkbox"
          v-model="includeTables"
          data-test-id="share-tables"
          :disabled="busy"
        />{{
          ru
            ? 'Включить все строки таблиц в следующую передачу'
            : 'Include all table rows in the next export'
        }}</label
      >
      <label
        ><input
          data-test-id="offline-media"
          v-model="includeMedia"
          type="checkbox"
          :disabled="busy"
        />
        {{
          ru
            ? 'Вложить исходные медиафайлы в HTML. Получатель сможет их извлечь.'
            : 'Include original media files in HTML. Recipients can extract them.'
        }}</label
      >
      <label v-for="item of available" :key="item.id">
        {{ ru ? 'Максимум в HTML' : 'HTML maximum' }} · {{ item.name }}
        <input
          data-test-id="offline-maximum"
          type="number"
          step="1"
          :min="item.initial"
          :disabled="busy"
          :value="counterLimits[item.id] ?? ''"
          @input="counterLimits[item.id] = ($event.target as HTMLInputElement).value"
          :placeholder="ru ? 'Без ограничения' : 'Unbounded'"
        />
        <small>{{
          ru
            ? 'При достижении максимума кнопка добавления недоступна. Исходный макет не изменится.'
            : 'At the limit the increment action is disabled. The source stays unchanged.'
        }}</small>
      </label>
      <button data-test-id="prototype-html" :disabled="busy" @click="run('html')">
        {{ ru ? 'Скачать HTML' : 'Download HTML' }}
      </button>
      <template v-if="remote">
        <label
          >{{ ru ? 'Срок новой ссылки' : 'New link lifetime' }}
          <select class="bg-transparent" v-model.number="hours" :disabled="busy">
            <option v-for="n in [1, 4, 8, 24]" :key="n" :value="n">
              {{ n }} {{ ru ? 'ч' : 'h' }}
            </option>
          </select>
        </label>
        <button :disabled="busy" @click="run('publish')">
          {{ ru ? 'Создать ссылку Cloud' : 'Create Cloud link' }}
        </button>
        <button :disabled="busy" @click="current">
          {{ ru ? 'Проверить текущую ссылку' : 'Check current link' }}
        </button>
        <button :disabled="busy || !link" @click="run('revoke')">
          {{ ru ? 'Отозвать ссылку' : 'Revoke link' }}
        </button>
      </template>
      <div v-if="remote && link" class="grid gap-2">
        <label
          >{{ ru ? 'ID гостей Cloud через запятую' : 'Cloud guest IDs, comma-separated' }}
          <input
            v-model="guest"
            maxlength="2600"
            autocomplete="off"
            class="w-full border border-border bg-transparent"
        /></label>
        <small>{{
          ru
            ? 'До 20 гостей с учётной записью. Список заменяет предыдущий. Пароль общий для показа. Передайте ссылку отдельно.'
            : 'Up to 20 signed-in guests. Replaces the list. One password per presentation. Send the link separately.'
        }}</small>
        <label
          >{{
            ru
              ? 'Пароль гостя, от 12 символов. Передайте отдельно.'
              : 'Guest password, at least 12 characters. Share separately.'
          }}
          <input
            type="password"
            v-model="password"
            maxlength="128"
            autocomplete="new-password"
            class="w-full border border-border bg-transparent"
        /></label>
        <button
          :disabled="busy || !guest.trim() || Boolean(password && password.trim().length < 12)"
          @click="changeGuest(false)"
        >
          {{ ru ? 'Разрешить просмотр' : 'Allow playback' }}
        </button>
        <button
          v-for="person in roster"
          :key="person"
          class="break-all"
          :disabled="busy"
          @click="changeGuest(true, person)"
        >
          {{ ru ? 'Отозвать доступ' : 'Revoke' }} · {{ person }}
        </button>
        <button v-if="roster.length > 1" :disabled="busy" @click="changeGuest(true)">
          {{ ru ? 'Отозвать все приглашения' : 'Remove all guests' }}
        </button>
        <span role="status">{{ result }}</span>
      </div>
      <p v-if="status" class="select-text break-all">{{ status }}</p>
    </div>
  </details>
</template>
