<script setup lang="ts">
import { computed, ref } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { imageDataURL, imageHeader } from '@open-pencil/scene-graph/images'

import { useEditorStore } from '@/app/editor/active-store'
import {
  branchEntry,
  processor,
  readBranches,
  videoFilter,
  type Branches
} from '@/app/editor/handoff/branches'
import { mediaClip } from '@/app/editor/handoff/media'
import { retouch } from '@/app/editor/handoff/retouch'
const { id, ru, video = false } = defineProps<{ id: string; ru: boolean; video?: boolean }>()
const store = useEditorStore()
const tree = ref<Branches>()
const processTree = processor()
const output = computed(() => (tree.value ? processTree(tree.value)[tree.value.output] : undefined))
const source = ref(''),
  failed = ref(false)
let stamp = ''
function current() {
  const n = store.graph.getNode(id)
  if (!n) throw new Error('Missing')
  return { n, version: JSON.stringify([id, n.pluginData, n.fills]) }
}
function show(e: Event) {
  tree.value = undefined
  failed.value = false
  source.value = ''
  if (!(e.target as HTMLDetailsElement).open) return
  try {
    const { n, version } = current()
    stamp = version
    tree.value = readBranches(n, video)
    if (video) source.value = mediaClip(n)?.data ?? ''
    else {
      const b = store.graph.images.get(n.fills[0]?.imageHash ?? '')
      const info = b && imageHeader(b)
      if (
        b &&
        info &&
        ['image/png', 'image/jpeg'].includes(info.type) &&
        info.width * info.height <= 4194304
      )
        source.value = imageDataURL(b)
    }
  } catch {
    failed.value = true
  }
}
function save() {
  try {
    const { n, version } = current()
    const { state, graph } = store
    const profile = resolveEditorProfile(state)
    if (
      !tree.value ||
      !output.value ||
      stamp !== version ||
      n.locked ||
      !profile.edits ||
      profile.layerEdits !== 'all' ||
      !state.selectedIds.has(id) ||
      state.selectedIds.size !== 1
    )
      throw new Error('Changed')
    const patch = video
      ? { pluginData: n.pluginData }
      : retouch(graph, state.currentPageId, id, JSON.stringify(output.value))
    patch.pluginData = branchEntry({ ...n, ...patch }, tree.value, video)
    store.updateNodeWithUndo(id, patch, 'Apply media branch')
    stamp = current().version
    failed.value = false
  } catch {
    failed.value = true
  }
}
function popStep() {
  const t = tree.value
  if (!t) return
  t.nodes.pop()
  t.output = Math.min(t.output, t.nodes.length)
}
function append() {
  const t = tree.value
  if (!t || t.nodes.length >= 20) return
  t.nodes.push({ parent: t.output, channel: 'contrast', amount: 0.2 })
  t.output = t.nodes.length
}
const channels = ['exposure', 'contrast', 'saturation'] as const
const operations = [...channels, 'monochrome', 'reset'] as const
const labels = {
  monochrome: 'Обесцветить',
  reset: 'К оригиналу',
  exposure: 'Экспозиция',
  contrast: 'Контраст',
  saturation: 'Насыщенность'
}
</script>
<template>
  <details data-test-id="media-branches" @toggle="show">
    <summary>{{ ru ? 'Ветки коррекции' : 'Adjustment branches' }}</summary>
    <div v-if="tree" class="grid gap-2">
      <small>{{ ru ? 'Общие настройки источника' : 'Shared input' }}</small>
      <label v-for="key in channels" :key="key"
        >{{ ru ? labels[key] : key }} {{ tree.input[key] }}
        <input
          v-model.number="tree.input[key]"
          type="range"
          min="-1"
          max="1"
          step="0.05"
          class="w-full"
      /></label>
      <div v-for="(item, i) in tree.nodes" :key="i" class="grid gap-1 border-t border-border">
        <label
          >{{ i + 1 }} ←
          <select
            v-model.number="item.parent"
            :aria-label="(ru ? 'Источник ' : 'Input ') + (i + 1)"
          >
            <option v-for="n in i + 1" :key="n" :value="n - 1">{{ n - 1 }}</option>
          </select></label
        >
        <select
          v-model="item.channel"
          @change="
            item.amount = item.channel === 'monochrome' ? Math.max(0, item.amount) : item.amount
          "
          :aria-label="(ru ? 'Канал ' : 'Channel ') + (i + 1)"
        >
          <option v-for="key in operations" :key="key" :value="key">
            {{ ru ? labels[key] : key }}
          </option>
        </select>
        <label v-if="item.channel !== 'reset'"
          >{{ item.amount
          }}<input
            v-model.number="item.amount"
            :aria-label="(ru ? 'Сила ' : 'Amount ') + (i + 1)"
            class="w-full"
            type="range"
            :min="item.channel === 'monochrome' ? 0 : -1"
            max="1"
            step="0.05"
        /></label>
      </div>
      <label
        >{{ ru ? 'Выход' : 'Output' }}
        <select v-model.number="tree.output">
          <option v-for="i in tree.nodes.length + 1" :key="i" :value="i - 1">{{ i - 1 }}</option>
        </select></label
      >
      <button :disabled="tree.nodes.length >= 20" @click="append">
        {{ ru ? 'Добавить ветку от выхода' : 'Branch from output' }}
      </button>
      <button :disabled="!tree.nodes.length" @click="popStep">
        {{ ru ? 'Убрать последний шаг' : 'Remove last step' }}
      </button>
      <video
        v-if="video && source"
        controls
        playsinline
        :src="source"
        class="w-full"
        :style="{ filter: videoFilter(output) }"
      />
      <img
        v-else-if="source"
        class="w-full"
        :src="source"
        :style="{ filter: videoFilter(output) }"
        alt=""
      />
      <button @click="save">{{ ru ? 'Применить вариант' : 'Apply branch' }}</button>
    </div>
    <p v-if="failed" role="alert">
      {{
        ru
          ? 'Слой изменился или защищён. Откройте заново.'
          : 'Changed or protected layer. Reopen to refresh.'
      }}
    </p>
  </details>
</template>
