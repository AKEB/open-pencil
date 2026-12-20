<script setup lang="ts">
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { reviewRows, setReviewed } from '@/app/editor/handoff/checklist'

defineProps<{ ru: boolean }>()
const store = useEditorStore()
const selection = useSceneComputed(() => {
  const [id] = store.state.selectedIds
  if (!id || store.state.selectedIds.size !== 1) return
  const rows = reviewRows(store.graph, id)
  if (!rows.length) return
  return { id, rows, locked: store.graph.getNode(id)?.locked }
})
function toggle(id: string, event: Event) {
  if (selection.value)
    setReviewed(store, selection.value.id, id, (event.target as HTMLInputElement).checked)
}
</script>
<template>
  <fieldset
    v-if="selection"
    class="grid max-h-56 gap-1 overflow-auto p-3 text-xs"
    :disabled="selection.locked"
  >
    <legend>{{ ru ? 'Сверка свойств' : 'Property review' }}</legend>
    <label v-for="row in selection.rows" :key="row.id" class="flex gap-2"
      ><input
        type="checkbox"
        :disabled="row.locked"
        :checked="row.text.startsWith('☑')"
        @change="toggle(row.id, $event)"
      />{{ row.text.slice(2) }}</label
    >
  </fieldset>
</template>
