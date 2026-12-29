<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { vTestId } from '@open-pencil/vue/testing'

import { useEditorStore } from '@/app/editor/active-store'
import {
  anchors,
  dimension,
  measures,
  links,
  field,
  type Measure
} from '@/app/editor/handoff/measure'
import { externalLink } from '@/app/editor/handoff/playback'
import { handoff } from '@/app/editor/handoff/rollout'
import Tip from '@/components/ui/overlay/Tip.vue'

import ScreenshotDiff from './ScreenshotDiff.vue'
import VersionPanel from './VersionPanel.vue'
const { ru: inputRu } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const canWrite = computed(() => handoffProfile(store.state).annotate)
const labels = computed(() =>
  inputRu
    ? { width: 'Ширина', height: 'Высота', x: 'Зазор X', y: 'Зазор Y' }
    : { width: 'Width', height: 'Height', x: 'Gap X', y: 'Gap Y' }
)
const data = useSceneComputed(() => {
  const ids = [...store.state.selectedIds]
  if (!ids.length || ids.length > 2) return
  const n = store.graph.getNode(ids[0])
  if (!n) return
  const second = store.graph.getNode(ids[1])
  const targets = anchors(store.graph, store.state.currentPageId, store.state.sceneVersion)
  const ms = measures(n)
  return {
    id: n.id,
    name: n.name,
    second: second?.id,
    anchor: second && field(second, 'anchor'),
    ms,
    links: links(n),
    values: ms.map((m) => dimension(store.graph, n, m, targets)?.value)
  }
})
function pin(kind: Measure['kind']) {
  const d = data.value
  if (!d || !canWrite.value) return
  const target = d.second ? (d.anchor ?? d.second) : undefined
  if (d.ms.some((m) => m.kind === kind && m.target === target)) return
  const edits: Parameters<typeof store.writeHandoff>[0] = []
  if (d.second && !d.anchor && target) edits.push({ id: d.second, key: 'anchor', value: target })
  edits.push({ id: d.id, key: 'measures', value: JSON.stringify([...d.ms, { kind, target }]) })
  store.writeHandoff(edits)
}
const url = ref(''),
  label = ref('')
watch(
  () => data.value?.id,
  () => {
    label.value = ''
    url.value = ''
  }
)
function save(key: 'measures' | 'links', items: unknown[]) {
  if (data.value && canWrite.value)
    store.writeHandoff([
      { id: data.value.id, key, value: items.length ? JSON.stringify(items) : null }
    ])
}
function attach() {
  const href = externalLink(url.value)
  if (!href || !data.value) return
  save('links', [
    ...data.value.links,
    { url: href, label: label.value.trim() || new URL(href).hostname }
  ])
  label.value = ''
  url.value = ''
}
const choices = computed<Measure['kind'][]>(() =>
  data.value?.second ? ['x', 'y'] : ['width', 'height']
)
</script>
<template>
  <div v-if="data" class="grid gap-2 border-b border-border p-3">
    <strong>{{ ru ? 'Измерения' : 'Measurements' }}</strong>
    <div v-if="canWrite" class="flex flex-wrap gap-2">
      <button
        v-for="kind of choices"
        :key="kind"
        v-test-id="'pin-' + kind"
        class="rounded border border-border px-2 py-1 hover:text-accent"
        @click="pin(kind)"
      >
        + {{ labels[kind] }}
      </button>
    </div>
    <small v-if="canWrite" class="text-muted">{{
      data.second
        ? (ru ? 'На слое ' : 'Pinned to ') + data.name
        : ru
          ? 'Выберите два слоя для измерения зазора'
          : 'Select two layers for a gap'
    }}</small>
    <template v-for="(m, i) in data.ms" :key="i">
      <div v-if="data.values[i] !== undefined" class="flex justify-between">
        <span>{{ labels[m.kind] }} · {{ data.values[i] }} px</span>
        <button
          v-if="canWrite"
          :aria-label="ru ? 'Удалить измерение' : 'Remove measurement'"
          @click="
            save(
              'measures',
              data.ms.filter((_, j) => j !== i)
            )
          "
        >
          ×
        </button>
      </div>
    </template>
    <template v-if="!data.second">
      <div v-for="(link, i) in data.links" :key="i" class="flex justify-between gap-2">
        <Tip as-child :label="link.url"
          ><a
            :href="externalLink(link.url)"
            target="_blank"
            rel="noopener noreferrer"
            class="truncate text-accent"
            >↗ {{ link.label }}</a
          ></Tip
        >
        <button
          v-if="canWrite"
          :aria-label="ru ? 'Удалить ссылку' : 'Remove link'"
          @click="
            save(
              'links',
              data.links.filter((_, j) => j !== i)
            )
          "
        >
          ×
        </button>
      </div>
      <details v-if="canWrite" :key="data.id">
        <summary class="cursor-pointer text-accent">
          {{ ru ? '+ Документация или задача' : '+ Documentation or task' }}
        </summary>
        <form class="mt-2 grid gap-2" @submit.prevent="attach">
          <input
            v-model="label"
            class="min-w-0 rounded border border-border p-1"
            :placeholder="ru ? 'Название' : 'Label'"
          />
          <input
            v-model="url"
            data-test-id="dev-url"
            class="min-w-0 rounded border border-border p-1"
            placeholder="https://"
          />
          <span v-if="url && !externalLink(url)" class="text-error">{{
            ru
              ? 'Введите ссылку HTTP или HTTPS без пароля'
              : 'Use HTTP or HTTPS without credentials'
          }}</span>
          <button
            class="rounded bg-accent p-1 text-white disabled:opacity-40"
            :disabled="!externalLink(url)"
          >
            {{ ru ? 'Прикрепить' : 'Attach' }}
          </button>
        </form>
      </details>
      <ScreenshotDiff
        v-if="handoff.compare && handoff.assets"
        :id="data.id"
        :key="data.id + '-shot'"
        :ru="ru"
      />
      <VersionPanel
        v-if="handoff.compare"
        :key="data.id"
        :id="data.id"
        :ru="ru"
        :editable="canWrite"
      />
    </template>
  </div>
</template>
