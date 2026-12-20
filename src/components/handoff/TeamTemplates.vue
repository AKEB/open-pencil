<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'

const { kind, content, ru } = defineProps<{ kind: string; content: string; ru: boolean }>()
const emit = defineEmits<{ load: [value: string, revision: string] }>()
const store = useEditorStore()
const cloud = computed(() => cloudHandoff(store))
type Result = Awaited<ReturnType<NonNullable<typeof cloud.value>['templates']>>
type Item = Result['items'][number]
const data = ref<Result>(),
  name = ref(''),
  busy = ref(false),
  error = ref(false)
let revision = 0
function reset() {
  revision++
  data.value = undefined
  busy.value = false
  name.value = ''
  error.value = false
}
watch([() => kind, () => store.getStorageBinding()], reset, { flush: 'sync' })
onBeforeUnmount(reset)
function approve(change: { name: string; content: string | null }) {
  return window.confirm(
    (ru
      ? 'Вся команда увидит изменение. Исключите секреты и персональные данные. Продолжить?'
      : 'Visible to the whole workspace. Remove secrets and customer data. Continue?') +
      '\n' +
      change.name +
      '\n' +
      (change.content ?? (ru ? 'Снять с публикации' : 'Withdraw'))
  )
}
async function run(action: 'refresh' | 'copy' | 'publish' | 'withdraw', item?: Item) {
  if (!cloud.value || busy.value) return
  const change =
    action === 'publish' || action === 'withdraw'
      ? {
          name: item?.name ?? name.value.trim(),
          content: action === 'withdraw' ? null : content.trim(),
          revision: item?.revision ?? null
        }
      : undefined
  if (change && !approve(change)) return
  const job = ++revision
  busy.value = true
  try {
    const next = await cloud.value.templates(kind, change)
    if (job !== revision) return
    data.value = next
    if (action === 'copy') {
      const fresh = next.items.find((t) => t.revision === item?.revision)
      if (!fresh) throw new Error('Template changed')
      emit('load', fresh.content, fresh.revision)
    }
    name.value = ''
    error.value = false
  } catch {
    if (job === revision) {
      error.value = true
      data.value = undefined
    }
  } finally {
    if (job === revision) busy.value = false
  }
}
</script>
<template>
  <details
    v-if="cloud"
    @toggle="($event.target as HTMLDetailsElement).open ? run('refresh') : reset()"
  >
    <summary>{{ ru ? 'Шаблоны команды' : 'Team templates' }}</summary>
    <fieldset :disabled="busy" class="grid gap-1">
      <button type="button" @click="run('refresh')">
        {{ ru ? 'Обновить список' : 'Refresh list' }}
      </button>
      <p v-if="error" role="alert">
        {{
          ru
            ? 'Проверьте версию, права и имя. Обновите список.'
            : 'Check version, permissions and name. Refresh the list.'
        }}
      </p>
      <template v-if="data?.manage">
        <input
          v-model="name"
          maxlength="60"
          :aria-label="ru ? 'Имя для команды' : 'Team template name'"
          class="w-full border"
        />
        <button type="button" :disabled="!name.trim() || !content.trim()" @click="run('publish')">
          {{ ru ? 'Опубликовать для команды' : 'Publish to team' }}
        </button>
      </template>
      <div v-for="item in data?.items" :key="item.revision" class="grid gap-1 border-t">
        <strong class="break-all">{{ item.name }}</strong>
        <details>
          <summary>{{ ru ? 'Просмотр' : 'Preview' }}</summary>
          <pre class="max-h-36 overflow-auto whitespace-pre-wrap">{{ item.content }}</pre>
        </details>
        <button v-if="kind === 'connector'" type="button" @click="run('copy', item)">
          {{ ru ? 'Подключить' : 'Connect' }}
        </button>
        <button v-else type="button" @click="run('copy', item)">
          {{
            kind === 'inspector'
              ? ru
                ? 'Установить'
                : 'Install inspector'
              : ru
                ? 'Загрузить копию'
                : 'Load copy'
          }}
        </button>
        <template v-if="data?.manage">
          <button
            type="button"
            :disabled="!content.trim() || content === item.content"
            @click="run('publish', item)"
          >
            {{ ru ? 'Заменить текущим' : 'Replace with current' }}
          </button>
          <button type="button" @click="run('withdraw', item)">
            {{ ru ? 'Снять с публикации' : 'Withdraw' }}
          </button>
        </template>
      </div>
    </fieldset>
  </details>
</template>
