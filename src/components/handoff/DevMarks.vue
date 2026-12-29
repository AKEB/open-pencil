<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { vTestId } from '@open-pencil/vue/testing'

import { useEditorStore } from '@/app/editor/active-store'
import {
  anchors,
  dimension,
  dimensionBetween,
  measures,
  measureOptions,
  measureLabel,
  measurementTarget,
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
    ? {
        width: 'Ширина',
        height: 'Высота',
        x: 'Зазор X',
        y: 'Зазор Y',
        left: 'Слева',
        right: 'Справа',
        top: 'Сверху',
        bottom: 'Снизу'
      }
    : {
        width: 'Width',
        height: 'Height',
        x: 'Gap X',
        y: 'Gap Y',
        left: 'Left',
        right: 'Right',
        top: 'Top',
        bottom: 'Bottom'
      }
)
const data = useSceneComputed(() => {
  const ids = [...store.state.selectedIds]
  if (!ids.length || ids.length > 2) return
  const n = store.graph.getNode(ids[0])
  if (!n) return
  const second = store.graph.getNode(ids[1])
  const targets = anchors(store.graph, store.state.currentPageId, store.state.sceneVersion)
  const ms = measures(n)
  const options: Measure[] = second
    ? measureOptions(store.graph, n, second)
    : [{ kind: 'width' }, { kind: 'height' }]
  const anchor = second && field(second, 'anchor')
  const target = anchor || undefined
  const ambiguous = second && target && !measurementTarget(n, { kind: 'x', target }, targets)
  return {
    choices: options.map((m) => ({
      measure: ambiguous ? { ...m, target, targetId: second.id } : { ...m, target },
      pinned: ms.some(
        (item) =>
          measureLabel(item) === measureLabel(m) &&
          (second ? measurementTarget(n, item, targets)?.id === second.id : !item.target)
      ),
      key: measureLabel(m),
      value: second ? dimensionBetween(store.graph, n, m, second)?.value : undefined
    })),
    id: n.id,
    name: n.name,
    second: second?.id,
    anchor,
    ms,
    links: links(n),
    values: ms.map((m) => dimension(store.graph, n, m, targets)?.value)
  }
})
function pin(measure: Measure) {
  const d = data.value
  if (!d || !canWrite.value) return
  const target = d.second ? (measure.target ?? crypto.randomUUID()) : undefined
  const edits: Parameters<typeof store.writeHandoff>[0] = []
  if (d.second && !d.anchor && target) edits.push({ id: d.second, key: 'anchor', value: target })
  const keep = d.ms.filter(
    (item, i) =>
      !(
        measure.target &&
        item.target === measure.target &&
        !item.targetId &&
        measureLabel(item) === measureLabel(measure) &&
        d.values[i] === undefined
      )
  )
  edits.push({
    id: d.id,
    key: 'measures',
    value: JSON.stringify([...keep, { ...measure, target }])
  })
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
</script>
<template>
  <div v-if="data" class="grid gap-2 border-b border-border p-3">
    <strong>{{ ru ? 'Измерения' : 'Measurements' }}</strong>
    <div v-if="canWrite" class="flex flex-wrap gap-2">
      <button
        v-for="choice of data.choices"
        :key="choice.key"
        v-test-id="'pin-' + choice.key"
        :disabled="choice.pinned"
        class="rounded border border-border px-2 py-1 enabled:hover:text-accent disabled:text-muted"
        @click="pin(choice.measure)"
      >
        {{ choice.pinned ? '✓' : '+' }} {{ labels[choice.key]
        }}<template v-if="choice.value !== undefined"> · {{ choice.value }} px</template>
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
        <span>{{ labels[measureLabel(m)] }} · {{ data.values[i] }} px</span>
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
