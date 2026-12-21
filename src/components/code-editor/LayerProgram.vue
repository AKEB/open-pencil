<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'

import { createDesignJSXEditSession, previewDesignJSX } from '@/app/code/live-preview'
import { useEditorStore } from '@/app/editor/active-store'
import AppButton from '@/components/ui/button/AppButton.vue'

const store = useEditorStore()
const { generated, busy } = defineProps<{ generated: string; busy: boolean }>()
const target = computed(() => {
  void store.state.sceneVersion
  const [id] = store.state.selectedIds
  if (store.state.selectedIds.size !== 1 || !id) return undefined
  const node = store.graph.getNode(id)
  if (node?.type === 'FRAME')
    return {
      id,
      source: node.pluginData.find((item) => item.pluginId === 'mglabs-code' && item.key === 'jsx')
        ?.value
    }
  return undefined
})
const draft = ref('')
const running = ref(false)
const message = ref('')
const stale = ref(false)
const readOnly = computed(() => !resolveEditorProfile(store.state).edits)
let disposed = false
onScopeDispose(() => {
  disposed = true
})
watch(
  () => target.value?.id,
  () => {
    stale.value = false
    draft.value = target.value?.source ?? ''
    message.value = ''
  },
  { immediate: true }
)
watch(
  () => target.value?.source,
  (source, old) => {
    if (draft.value === (old ?? '') || draft.value === (source ?? '')) draft.value = source ?? ''
    else stale.value = true
  }
)
function restore() {
  draft.value = target.value?.source ?? ''
  stale.value = false
  message.value = ''
}
function detach() {
  const id = target.value?.id
  const node = id && store.graph.getNode(id)
  if (
    !node ||
    stale.value ||
    busy ||
    running.value ||
    readOnly.value ||
    !createDesignJSXEditSession(store).ok
  )
    return
  store.updateNodeWithUndo(
    node.id,
    {
      pluginData: node.pluginData.filter(
        (item) => item.pluginId !== 'mglabs-code' || item.key !== 'jsx'
      )
    },
    'Detach Design JSX'
  )
  draft.value = ''
  message.value = ''
}
async function run() {
  if (!target.value || busy || running.value || readOnly.value || stale.value) return
  const result = createDesignJSXEditSession(store)
  if (!result.ok) {
    message.value = result.error
    return
  }
  const version = store.state.sceneVersion
  const id = target.value.id
  const graph = store.graph
  const valid = () =>
    !disposed &&
    graph === store.graph &&
    target.value?.id === id &&
    !readOnly.value &&
    !busy &&
    version === store.state.sceneVersion
  running.value = true
  message.value = ''
  try {
    const rendered = await previewDesignJSX(store, result.session, draft.value, { valid })
    if (target.value?.id === id) message.value = rendered.ok ? 'Saved with frame' : rendered.error
  } finally {
    running.value = false
  }
}
</script>

<template>
  <details
    v-if="target"
    class="max-h-64 shrink-0 overflow-auto border-b border-border px-3 py-2 text-xs"
    @keydown.stop
  >
    <summary class="cursor-pointer">Frame program · Design JSX</summary>
    <p class="my-2">
      Review before running. Run replaces this frame and its children. Multiple frames share one
      editable container. Source is shared with anyone who can read the file. Never store secrets.
    </p>
    <textarea
      v-model="draft"
      aria-label="Frame source"
      spellcheck="false"
      class="w-full rounded border border-border p-1 font-mono"
      rows="5"
      :readonly="readOnly || running"
      @input="message = ''"
    />
    <div class="flex flex-wrap gap-1">
      <AppButton
        v-if="!readOnly && !draft"
        size="xs"
        :disabled="busy || running"
        @click="draft = generated"
        >Copy current JSX</AppButton
      >
      <AppButton
        v-if="!readOnly"
        size="xs"
        :disabled="!draft.trim() || stale || busy || running"
        @click="run"
        >Run and save</AppButton
      >
      <AppButton size="xs" :disabled="running" @click="restore">Reload source</AppButton>
      <AppButton
        v-if="target.source && !readOnly"
        size="xs"
        :disabled="running || busy || stale"
        @click="detach"
        >Detach code</AppButton
      >
    </div>
    <p role="status">
      {{ stale ? 'Source changed elsewhere. Reload source before running.' : message }}
    </p>
  </details>
</template>
