<script setup lang="ts">
import { computed, ref } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { offlineHtml, presentation } from '@/app/editor/handoff/presentation'

const props = defineProps<{ start: string; ru: boolean }>()
const store = useEditorStore()
const remote = computed(() => cloudHandoff(store))
const busy = ref(false),
  status = ref('')
async function run(mode: 'html' | 'publish' | 'revoke') {
  busy.value = true
  status.value = ''
  const cloud = remote.value
  try {
    if (mode === 'revoke') {
      if (
        cloud &&
        window.confirm(
          props.ru ? 'Отозвать текущую ссылку документа?' : 'Revoke current document link?'
        )
      ) {
        await cloud.publish(null)
        status.value = props.ru ? 'Ссылка отозвана' : 'Link revoked'
      }
      return
    }
    const { slides, names, skipped } = await presentation(store, props.start, mode === 'html')
    const summary =
      names.join(' → ') +
      (props.ru ? '\nПропущено взаимодействий: ' : '\nSkipped interactions: ') +
      skipped
    if (mode === 'html') {
      if (
        window.confirm(
          summary + (props.ru ? '\nСкачать автономный HTML?' : '\nDownload offline HTML?')
        )
      )
        downloadBlob(new TextEncoder().encode(offlineHtml(slides)), 'prototype.html', 'text/html')
      return
    }
    if (
      cloud &&
      window.confirm(
        summary +
          (props.ru
            ? '\nЗаменить ссылку? Участники пространства со ссылкой смогут смотреть 24 часа.'
            : '\nReplace link? Workspace members with the link can view for 24 hours.')
      )
    )
      status.value = await cloud.publish(slides)
  } catch {
    status.value = props.ru
      ? 'Не удалось выполнить действие. Проверьте права и размер сценария.'
      : 'Check permissions and presentation size.'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details>
    <summary class="cursor-pointer">{{ ru ? 'Передать сценарий' : 'Share flow' }}</summary>
    <div class="grid grid-cols-1 gap-2 py-2">
      <p class="text-muted">
        {{
          ru
            ? 'Клики, условия и переменные. Cloud до 100 состояний. HTML до 96 МиБ изображений и 80 динамических шагов. В HTML также диалоги, затухание и прокрутка по шагам.'
            : 'Clicks, conditions and variables. Cloud up to 100 states. HTML up to 96 MiB of images and 80 dynamic steps. HTML also supports overlays, fades and paged scrolling.'
        }}
      </p>
      <button data-test-id="prototype-html" :disabled="busy" @click="run('html')">
        {{ ru ? 'Скачать HTML' : 'Download HTML' }}
      </button>
      <template v-if="remote">
        <button :disabled="busy" @click="run('publish')">
          {{ ru ? 'Создать ссылку Cloud' : 'Create Cloud link' }}
        </button>
        <button :disabled="busy" @click="run('revoke')">
          {{ ru ? 'Отозвать ссылку' : 'Revoke link' }}
        </button>
      </template>
      <p v-if="status" class="select-text break-all">{{ status }}</p>
    </div>
  </details>
</template>
