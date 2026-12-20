<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { vTestId } from '@open-pencil/vue/testing'

import { isCloudBinding } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { createTextClipboard } from '@/app/editor/clipboard/text'
import { inspectProperties, type InspectSection } from '@/app/editor/handoff/inspect'
import { motionDetails } from '@/app/editor/handoff/motion-inspect'
import { nativeCode } from '@/app/editor/handoff/native'
import { reviewChanges } from '@/app/editor/handoff/review'
import { handoff } from '@/app/editor/handoff/rollout'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'
import StatusDot from '@/components/statuses/StatusDot.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import BaselineHistory from './BaselineHistory.vue'
import CampaignExport from './CampaignExport.vue'
import CampaignProof from './CampaignProof.vue'
import ComponentMapping from './ComponentMapping.vue'
import DevAnnotations from './DevAnnotations.vue'
import DevMarks from './DevMarks.vue'
import DevSpecifications from './DevSpecifications.vue'
import InspectorWidget from './InspectorWidget.vue'
import ResponsivePreview from './ResponsivePreview.vue'
import SiteExport from './SiteExport.vue'
import WorkspaceConnector from './WorkspaceConnector.vue'

const emit = defineEmits<{ code: [source: 'react' | 'vue'] }>()
const store = useEditorStore()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const copy = createTextClipboard()
const titles: Record<InspectSection['id'], [string, string]> = {
  geometry: ['Размер и положение', 'Size and position'],
  layout: ['Авторазметка', 'Auto layout'],
  text: ['Типографика', 'Typography'],
  paint: ['Заливки и обводки', 'Fills and strokes'],
  effects: ['Эффекты', 'Effects'],
  variables: ['Переменные', 'Variables'],
  component: ['Компонент', 'Component']
}
const search = ref('')
const filter = ref('')
const progress = ref('')
const error = ref('')
const indexed = ref('')
const pages = useSceneComputed(() => store.graph.getPages())
const pageKey = computed(() => JSON.stringify(pages.value.map((p) => p.id)))
const entries = computed(() => {
  void store.state.sceneVersion
  void indexed.value
  const cloud = isCloudBinding(store.getStorageBinding())
  const groups = new Map<
    string,
    {
      id: string
      name: string
      changes: ReturnType<typeof reviewChanges>
      status: NonNullable<ReturnType<typeof store.getShownStatus>>
    }[]
  >()
  for (const n of store.graph.getAllNodes()) {
    if (!n.status) continue
    const status = store.getShownStatus(n.id)
    const page = store.graph.pageOf(n.id)
    if (!page || !status) continue
    const list = groups.get(page) ?? []
    list.push({ id: n.id, name: n.name, changes: reviewChanges(store.graph, n, cloud), status })
    groups.set(page, list)
  }
  return groups
})
const groups = computed(() => {
  const query = search.value.trim().toLowerCase()
  return pages.value.flatMap((p) => {
    const items = (entries.value.get(p.id) ?? []).filter(
      (e) =>
        (!filter.value || e.status.id === filter.value) &&
        (p.name + ' ' + e.name).toLowerCase().includes(query)
    )
    return items.length ? [{ page: p, items }] : []
  })
})
const states = useSceneComputed(() => store.statusWorkflow().states)
const selected = useSceneComputed(() => {
  if (store.state.selectedIds.size !== 1) return null
  const [id] = store.state.selectedIds
  const n = store.graph.getNode(id)
  return n
    ? {
        ...inspectProperties(store.graph, n),
        motion: motionDetails(n),
        id,
        name: n.name,
        parent: n.parentId,
        component: n.componentId,
        children: store.graph.getChildren(id).map((c) => ({ id: c.id, name: c.name }))
      }
    : null
})
const formats = computed(() =>
  handoff.assets && selected.value
    ? (['png', 'svg'] as const).filter((fmt) =>
        store.listSelectionExportFormats().some((f) => f.id === fmt)
      )
    : []
)
const platform = ref<'SwiftUI' | 'Compose' | 'Flutter'>('SwiftUI')
const showNative = ref(false)
const snippet = computed(() => {
  if (!showNative.value || !formats.value.length || !selected.value) return undefined
  const n = store.graph.getNode(selected.value.id)
  return n && nativeCode(store.graph, n, platform.value)
})
const origin = shallowRef<{ page: string; ids: string[]; x: number; y: number; zoom: number }>()
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})
async function run(label: string, action: () => Promise<void>) {
  if (progress.value) return
  error.value = ''
  progress.value = label
  try {
    await action()
  } catch {
    error.value = ru.value
      ? 'Не удалось выполнить действие. Повторите попытку.'
      : 'Could not complete the action. Try again.'
  } finally {
    progress.value = ''
  }
}
function indexPages() {
  const key = pageKey.value
  const graph = store.graph
  return run('…', async () => {
    const list = pages.value
    for (const [i, p] of list.entries()) {
      if (disposed || graph !== store.graph || pageKey.value !== key) return
      progress.value = i + 1 + ' / ' + list.length + ' · ' + p.name
      await store.loadPageNodes(p.id)
    }
    if (!disposed && store.graph === graph) indexed.value = key
  })
}
function remember() {
  const s = store.state
  origin.value ??= {
    page: s.currentPageId,
    ids: [...s.selectedIds],
    x: s.panX,
    y: s.panY,
    zoom: s.zoom
  }
}
function switchPage(id: string) {
  remember()
  return run(store.graph.getNode(id)?.name || '…', () => store.switchPage(id))
}
function focus(id: string) {
  return run(ru.value ? 'Загрузка…' : 'Loading…', async () => {
    const graph = store.graph
    if (!graph.getNode(id)) {
      const page = await store.pageHoldingNode(id)
      if (page && !disposed && graph === store.graph) await store.loadPageNodes(page)
    }
    if (disposed || graph !== store.graph) return
    if (!graph.getNode(id)) {
      error.value = ru.value
        ? 'Исходный слой недоступен в этом файле'
        : 'Source layer unavailable in this file'
      return
    }
    remember()
    await focusNodesOnTheirPage(store, [id])
  })
}
function restore() {
  const before = origin.value
  if (!before) return
  return run(ru.value ? 'Возврат…' : 'Returning…', async () => {
    if (store.state.currentPageId !== before.page) await store.switchPage(before.page)
    if (disposed || store.state.currentPageId !== before.page) return
    store.select(before.ids.filter((id) => store.graph.getNode(id)))
    store.zoomToLevel(before.zoom)
    store.pan(before.x - store.state.panX, before.y - store.state.panY)
    origin.value = undefined
  })
}
</script>
<template>
  <section
    data-test-id="dev-inspect"
    class="flex min-h-0 flex-1 flex-col overflow-y-auto text-xs text-surface"
  >
    <div class="grid shrink-0 grid-cols-1 gap-2 border-b border-border p-3">
      <div class="flex items-center justify-between">
        <strong>{{ ru ? 'Передача в разработку' : 'Handoff' }}</strong
        ><button v-if="origin" class="text-accent" :disabled="!!progress" @click="restore">
          ← {{ ru ? 'Назад' : 'Return' }}
        </button>
      </div>
      <select
        v-if="pages.length > 1"
        class="min-w-0 rounded border border-border bg-panel p-1"
        :aria-label="ru ? 'Страница' : 'Page'"
        :value="store.state.currentPageId"
        :disabled="!!progress"
        @change="switchPage(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="p in pages" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <input
        v-model="search"
        data-test-id="handoff-search"
        type="search"
        class="min-w-0 rounded border border-border bg-transparent px-2 py-1.5"
        :placeholder="ru ? 'Найти экран или страницу' : 'Find screen or page'"
      />
      <select
        v-model="filter"
        data-test-id="handoff-filter"
        class="min-w-0 rounded border border-border bg-panel p-1"
        :aria-label="ru ? 'Статус' : 'Status'"
      >
        <option value="">{{ ru ? 'Все статусы' : 'All statuses' }}</option>
        <option v-for="s in states" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
      <button
        v-if="pages.length > 1 && indexed !== pageKey"
        data-test-id="handoff-index"
        :disabled="!!progress"
        class="text-start text-accent"
        @click="indexPages"
      >
        {{ ru ? 'Загрузить все страницы для поиска' : 'Load all pages for search' }}
      </button>
      <span v-if="progress" role="status" class="truncate text-muted">{{ progress }}</span>
      <p v-if="error" role="alert" class="text-error">{{ error }}</p>
      <div class="max-h-40 overflow-y-auto">
        <div v-for="group in groups" :key="group.page.id">
          <p class="truncate py-1 font-medium text-muted">
            {{ group.page.name }} · {{ group.items.length }}
          </p>
          <button
            v-for="e in group.items"
            :key="e.id"
            class="flex w-full items-center gap-2 rounded px-1 py-1.5 text-start hover:bg-accent/10 aria-pressed:bg-accent/10"
            :aria-pressed="e.id === selected?.id"
            :disabled="!!progress"
            @click="focus(e.id)"
          >
            <StatusDot :color="e.status.color" /><Tip as-child :label="e.name"
              ><span class="flex-1 truncate">{{ e.name }}</span></Tip
            ><Tip
              as-child
              v-if="e.changes"
              :label="
                (ru ? 'Автор эталона · ' : 'Baseline by · ') +
                e.changes.baselineAuthor +
                ' · ' +
                e.changes.version
              "
              ><span data-test-id="handoff-changed" class="text-2xs font-medium"
                >{{ ru ? 'Изменено' : 'Changed' }} · {{ e.changes.count }}</span
              ></Tip
            ><span class="max-w-1/2 truncate text-2xs text-muted">{{ e.status.name }}</span>
          </button>
        </div>
        <p v-if="!groups.length" class="text-muted">
          {{ ru ? 'Нет подходящих слоёв' : 'No matching layers' }}
        </p>
      </div>
    </div>
    <BaselineHistory
      v-if="selected && isCloudBinding(store.getStorageBinding())"
      :key="selected.id"
      :id="selected.id"
      :ru="ru"
    />
    <SiteExport v-if="selected && formats.includes('png')" :key="'site-' + selected.id" :ru="ru" />
    <CampaignExport
      v-if="selected && formats.includes('png')"
      :key="'campaign-' + selected.id"
      :id="selected.id"
      :ru="ru"
    />
    <ResponsivePreview
      v-if="selected && formats.length"
      :id="selected.id"
      :key="'size-' + selected.id"
      :ru="ru"
    />
    <details v-if="selected?.motion && formats.length" class="p-3">
      <summary>{{ ru ? 'Анимация' : 'Motion' }}</summary>
      <label v-for="(snippet, key) in selected.motion" :key="key"
        >{{ key
        }}<textarea readonly class="w-full bg-transparent font-mono" rows="5" :value="snippet" />
      </label>
    </details>
    <CampaignProof :ru="ru" />
    <WorkspaceConnector :ru="ru" />
    <InspectorWidget
      v-if="selected && formats.length"
      :id="selected.id"
      :key="'widget-' + selected.id"
      :ru="ru"
    />
    <ComponentMapping v-if="selected" :id="selected.id" :key="selected.id" :ru="ru" />
    <DevSpecifications :id="selected?.id" :ru="ru" />
    <DevAnnotations :ru="ru" :id="selected?.id" />
    <DevMarks :ru="ru" />
    <template v-if="selected">
      <div class="grid shrink-0 grid-cols-1 gap-2 p-3">
        <strong class="break-words">{{ selected.name }}</strong>
        <div class="flex flex-wrap gap-2 text-accent">
          <button
            v-if="selected.parent && selected.parent !== store.state.currentPageId"
            @click="focus(selected.parent)"
          >
            ↑ {{ ru ? 'Родитель' : 'Parent' }}
          </button>
          <button
            v-if="selected.component"
            data-test-id="handoff-main"
            @click="focus(selected.component)"
          >
            {{ ru ? 'К компоненту' : 'Main component' }}
          </button>
        </div>
        <select
          v-if="selected.children.length"
          :key="selected.id"
          data-test-id="handoff-child"
          class="min-w-0 rounded border border-border bg-panel p-1"
          :aria-label="ru ? 'Вложенные слои' : 'Child layers'"
          value=""
          @change="focus(($event.target as HTMLSelectElement).value)"
        >
          <option disabled value="">{{ ru ? 'Вложенные слои' : 'Child layers' }}</option>
          <option v-for="c in selected.children" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <div class="flex gap-1">
          <button
            class="flex-1 rounded bg-accent px-2 py-1.5 font-medium text-white"
            data-test-id="handoff-css"
            @click="copy(selected.css, 'CSS')"
          >
            {{ ru ? 'Копировать CSS' : 'Copy CSS' }}
          </button>
          <button
            v-for="source in ['react', 'vue'] as const"
            :key="source"
            class="rounded border border-border px-2 capitalize hover:bg-accent/10"
            v-test-id="'handoff-' + source"
            @click="emit('code', source)"
          >
            {{ source }}
          </button>
        </div>
      </div>
      <details
        v-if="formats.length"
        class="shrink-0 border-t border-border p-3"
        data-test-id="native-code"
        @toggle="showNative = ($event.target as HTMLDetailsElement).open"
      >
        <summary>SwiftUI / Compose / Flutter</summary>
        <div class="grid gap-2 pt-2">
          <select v-model="platform" class="bg-panel" aria-label="Platform">
            <option>SwiftUI</option>
            <option>Compose</option>
            <option>Flutter</option>
          </select>
          <small>{{
            ru
              ? 'Строки и колонки без переноса, однотонная заливка, до 80 слоёв. Без эффектов, обводок, поворотов и подбора шрифтов.'
              : 'Simple rows, columns and solid fills, up to 80 layers. No effects, strokes, rotation or font matching.'
          }}</small>
          <template v-if="snippet">
            <pre class="max-h-60 select-text overflow-auto whitespace-pre-wrap break-all">{{
              snippet
            }}</pre>
            <button @click="copy(snippet, platform)">
              {{ ru ? 'Копировать' : 'Copy' }} {{ platform }}
            </button>
          </template>
          <small v-else>{{
            ru ? 'Выберите более простой видимый слой' : 'Select a simpler visible layer'
          }}</small>
        </div>
      </details>
      <details
        v-for="part in selected.sections"
        :key="part.id"
        open
        class="shrink-0 border-t border-border px-3 py-2"
      >
        <summary class="cursor-pointer py-1 font-medium">{{ titles[part.id][ru ? 0 : 1] }}</summary>
        <button
          v-for="(row, i) in part.properties"
          :key="i"
          class="block w-full rounded py-1.5 text-start hover:bg-accent/10"
          :aria-description="ru ? 'Скопировать значение' : 'Copy value'"
          @click="copy(row.value, row.key)"
        >
          <span class="flex flex-wrap items-center justify-between gap-1.5"
            ><span class="break-all text-muted">{{ row.key }}</span
            ><code
              class="inline-flex min-w-0 items-center gap-1 whitespace-pre-wrap [overflow-wrap:anywhere]"
              dir="ltr"
              ><span
                v-if="row.swatch"
                class="size-3 shrink-0 rounded-sm border border-border"
                :style="{ backgroundColor: row.swatch }"
              />{{ row.value }}</code
            ></span
          >
          <span v-if="row.detail" class="block break-words text-2xs text-muted">{{
            row.detail
          }}</span>
        </button>
      </details>
      <div
        v-if="formats.length"
        class="flex shrink-0 items-center gap-2 border-t border-border p-3"
      >
        <strong class="flex-1">{{ ru ? 'Экспорт' : 'Export' }}</strong>
        <button
          v-for="fmt in formats"
          :key="fmt"
          class="rounded border border-border px-2 py-1 uppercase hover:bg-accent/10"
          v-test-id="'handoff-' + fmt"
          @click="run(fmt, () => store.exportSelection(1, fmt))"
        >
          {{ fmt }} ↓
        </button>
      </div>
    </template>
    <p v-else class="p-3 text-muted">
      {{ ru ? 'Выберите один слой на холсте' : 'Select one layer on the canvas' }}
    </p>
  </section>
</template>
