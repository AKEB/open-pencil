<script setup lang="ts">
import { zipSync } from 'fflate'
import { ref, onScopeDispose, useTemplateRef } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { handoff } from '@/app/editor/handoff/rollout'
import { buildSite, sitePages } from '@/app/editor/handoff/site'
const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const list = ref<
  { slug: string; title: string; description: string; include: boolean; mobile: string }[]
>([])
const catalog = ref(false)
const busy = ref(false),
  failed = ref(false)
const endpoint = import.meta.env.VITE_MGLABS_SITE_ORIGIN as string | undefined
const token = useTemplateRef('token')
const published = ref('')
const permitted = useSceneComputed(() => handoff.assets && handoffProfile(store.state).annotate)
const lifecycle = new AbortController()
onScopeDispose(() => lifecycle.abort())
async function send(zip: Uint8Array, fresh: () => boolean) {
  const key = token.value?.value.trim() ?? ''
  if (token.value) token.value.value = ''
  if (
    !endpoint ||
    !endpoint.startsWith('https://') ||
    new URL(endpoint).origin !== endpoint ||
    !permitted.value ||
    !/^[a-zA-Z0-9_-]{32,128}$/.test(key)
  )
    throw new Error('Check publisher credentials')
  const call = (method: string, version?: string) =>
    fetch(endpoint + '/_publish', {
      method,
      headers: version
        ? { Authorization: 'Bearer ' + key, 'Content-Type': 'application/zip', 'If-Match': version }
        : { Authorization: 'Bearer ' + key },
      body: version ? Uint8Array.from(zip) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: lifecycle.signal
    })
  const read = async (response: Response) => {
    if (!response.ok) throw new Error('Publishing refused')
    const result: unknown = await response.json()
    if (
      !result ||
      typeof result !== 'object' ||
      !('version' in result) ||
      typeof result.version !== 'string' ||
      !/^(empty|[a-f0-9]{64})$/.test(result.version)
    )
      throw new Error('Invalid release')
    return result.version
  }
  const before = await read(await call('GET'))
  const pages = list.value
    .filter((p) => p.include)
    .map((p) => p.slug)
    .join(', ')
  if (!fresh() || !permitted.value || lifecycle.signal.aborted) throw new Error('Selection changed')
  if (
    !window.confirm(
      (ru ? 'Заменить сайт на ' : 'Replace website at ') +
        endpoint +
        '?\n' +
        pages +
        ' · ' +
        before.slice(0, 10)
    )
  )
    return
  published.value = await read(await call('POST', before))
}
let revision = -1
function refresh() {
  failed.value = false
  published.value = ''
  if (token.value) token.value.value = ''
  catalog.value = false
  list.value = []
  revision = store.state.sceneVersion
  try {
    list.value = sitePages(store.graph, store.state.currentPageId).map((p) => ({
      ...p,
      title: p.slug,
      description: '',
      include: false
    }))
  } catch {
    failed.value = true
  }
}
async function build(online: boolean) {
  if (busy.value || !handoff.assets) return
  published.value = ''
  busy.value = true
  failed.value = false
  const page = store.state.currentPageId,
    scene = store.graph
  const fresh = () =>
    scene === store.graph &&
    page === store.state.currentPageId &&
    revision === store.state.sceneVersion
  try {
    if (!fresh()) throw new Error('Unable to complete Site Export operation')
    const files = await buildSite(
      scene,
      page,
      new Map(list.value.filter((p) => p.include).map((p) => [p.slug, p.title])),
      async (id) => {
        const result = await store.renderExportImage([id], 1, 'PNG', page, {
          useAbsoluteBounds: true
        })
        if (!result || !fresh()) throw new Error('Unable to complete Site Export operation')
        return result
      },
      new Map(list.value.filter((p) => p.include).map((p) => [p.slug, p.description])),
      catalog.value
    )
    const zip = zipSync(files, { level: 0 })
    if (!fresh() || lifecycle.signal.aborted || !handoff.assets)
      throw new Error('Selection changed')
    if (online) await send(zip, fresh)
    else downloadBlob(zip, 'website.zip', 'application/zip')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details @toggle="($event.target as HTMLDetailsElement).open && refresh()">
    <summary>{{ ru ? 'Статический сайт' : 'Static website' }}</summary>
    <p>
      {{ ru ? 'Имена фреймов на странице' : 'Page frame names' }} @site/index/desktop,
      @site/index/mobile, @site/about/desktop …
    </p>
    <fieldset class="grid min-w-0 gap-2 px-2" :disabled="busy">
      <button @click="refresh">{{ ru ? 'Обновить' : 'Refresh' }}</button>
      <label
        ><input v-model="catalog" type="checkbox" />
        {{
          ru
            ? 'Каталог с поиском на главной странице. Каждая выбранная страница станет карточкой.'
            : 'Add search to the home page and a card for each selected page.'
        }}</label
      >
      <div v-for="p in list" :key="p.slug">
        <label class="flex min-h-6 items-center gap-2"
          ><input v-model="p.include" type="checkbox" class="size-4 shrink-0" /> {{ p.slug }}
          {{ p.mobile ? ' + mobile' : '' }}</label
        >
        <input
          v-model="p.title"
          maxlength="120"
          :aria-label="p.slug"
          class="w-full bg-transparent"
        />
        <label v-if="p.include"
          >{{ ru ? 'Описание для читателей страницы' : 'Page description' }}
          <textarea
            v-model="p.description"
            maxlength="1000"
            class="w-full bg-transparent"
          ></textarea>
        </label>
      </div>
      <button :disabled="!list.some((p) => p.include && p.slug === 'index')" @click="build(false)">
        {{ ru ? 'Выгрузить выбранные страницы' : 'Export selected pages' }} (ZIP)
      </button>
      <template v-if="endpoint && permitted">
        <label
          >{{ ru ? 'Ключ публикации' : 'Publication key' }} · {{ endpoint }}
          <input
            type="password"
            ref="token"
            autocomplete="off"
            class="w-full bg-transparent"
            maxlength="128"
          />
        </label>
        <button :disabled="!list.some((p) => p.include && p.slug === 'index')" @click="build(true)">
          {{ ru ? 'Проверить и опубликовать' : 'Review and publish' }}
        </button>
        <p v-if="published" role="status">
          {{ ru ? 'Опубликована версия' : 'Published release' }} · {{ published.slice(0, 10) }}
        </p>
      </template>
    </fieldset>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Обновите список. Проверьте размеры, имена и доступ к публикации.'
          : 'Refresh and check dimensions, unique names and publishing access.'
      }}
    </p>
  </details>
</template>
