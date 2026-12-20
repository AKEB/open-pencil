<script setup lang="ts">
import { fromUint8Array } from 'js-base64'
import { computed, ref, watch, onScopeDispose, useTemplateRef } from 'vue'

import { cloudHandoff } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { bitmap, canvas2D, savePNG } from '@/app/editor/handoff/photo-bitmap'
import { handoff } from '@/app/editor/handoff/rollout'

import TeamTemplates from './TeamTemplates.vue'
const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const client = computed(() => cloudHandoff(store))
const revision = ref(''),
  title = ref(''),
  width = ref(768),
  busy = ref(false),
  failed = ref(false)
const input = useTemplateRef('input')
let request: AbortController | undefined
function reset() {
  request?.abort()
  revision.value = ''
  busy.value = failed.value = false
  title.value = ''
  if (input.value) input.value.value = ''
}
watch(client, reset)
onScopeDispose(reset)
function choose(_content: string, key: string) {
  reset()
  revision.value = key
}
async function exportProof() {
  const api = client.value,
    file = input.value?.files?.[0]
  if (!api || busy.value || !file || !revision.value || !handoff.assets) return
  request = new AbortController()
  const { signal } = request
  busy.value = true
  failed.value = false
  try {
    if (file.size > 4194304) throw new Error('File too large')
    const img = await bitmap(new Uint8Array(await file.arrayBuffer()))
    const ctx = canvas2D()
    ctx.canvas.width = img.width
    ctx.canvas.height = img.height
    ctx.putImageData(img, 0, 0)
    const photo = await savePNG(ctx.canvas)
    if (photo.length > 524288) throw new Error('Reduce image size')
    const bytes = await api.campaignProof(
      {
        revision: revision.value,
        title: title.value,
        width: width.value,
        photo: fromUint8Array(photo)
      },
      signal
    )
    signal.throwIfAborted()
    const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'image/svg+xml' }))
    try {
      const result = new Image()
      result.src = url
      await result.decode()
      ctx.canvas.width = width.value
      ctx.canvas.height = width.value === 768 ? 432 : 640
      ctx.drawImage(result, 0, 0, ctx.canvas.width, ctx.canvas.height)
      const png = await savePNG(ctx.canvas)
      if (!signal.aborted && api === client.value)
        downloadBlob(png, 'campaign-' + width.value + '.png', 'image/png')
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    if (!signal.aborted) failed.value = true
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
</script>
<template>
  <details v-if="client && handoff.assets" data-test-id="campaign-proof">
    <summary>{{ ru ? 'Защищённый баннер' : 'Protected banner' }}</summary>
    <p>
      {{
        ru
          ? 'Выберите утверждённую версию. В Cloud отправятся только фото и заголовок.'
          : 'Choose an approved template. Only your photo and title are sent to Cloud.'
      }}
    </p>
    <TeamTemplates kind="campaignLayout" :content="''" :ru="ru" @load="choose" />
    <fieldset v-if="revision" :disabled="busy" class="grid gap-2">
      <input v-model.trim="title" maxlength="28" :placeholder="ru ? 'Заголовок' : 'Headline'" />
      <input ref="input" type="file" accept="image/png,image/jpeg" class="min-w-0" />
      <select v-model.number="width">
        <option>768</option>
        <option>1440</option>
      </select>
      <button :disabled="!title" @click="exportProof">
        {{ ru ? 'Создать PNG через Cloud' : 'Generate PNG in Cloud' }}
      </button>
      <p v-if="failed" role="alert">
        {{
          ru
            ? 'Проверьте версию, заголовок и фото до 512 КиБ после преобразования в PNG.'
            : 'Check version, title and photo up to 512 KiB as PNG.'
        }}
      </p>
    </fieldset>
  </details>
</template>
