<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { createTextClipboard } from '@/app/editor/clipboard/text'
import { linkedCode, mappingTarget } from '@/app/editor/handoff/mapping'

const { id, raw, vue, ru } = defineProps<{ id: string; raw: string; vue: boolean; ru: boolean }>()
const store = useEditorStore()
const variants = useSceneComputed(() => {
  const node = store.graph.getNode(id)
  const mapping = node && mappingTarget(store.graph, node)
  if (!mapping) return []
  const list = [{ id, name: node.name, values: mapping.values }]
  if (mapping.target.type === 'COMPONENT_SET') {
    for (const child of store.graph.getChildren(mapping.target.id)) {
      if (!child.visible || child.id === id || child.type !== 'COMPONENT') continue
      const data = mappingTarget(store.graph, child)
      if (data) list.push({ id: child.id, name: child.name, values: data.values })
    }
  }
  return list
})
const open = ref(false)
const selected = ref('')
const changes = ref(new Map<string, string>())
function reset() {
  selected.value = id
  changes.value.clear()
}
watch([() => id, () => raw, () => store.graph, open], reset, { immediate: true, flush: 'sync' })
watch(selected, () => changes.value.clear(), { flush: 'sync' })
const properties = computed(() => variants.value.find((item) => item.id === selected.value)?.values)
const values = computed(() => {
  const current = new Map(properties.value)
  for (const [key, value] of changes.value) if (current.has(key)) current.set(key, value)
  return current
})
const sample = computed(() => properties.value && linkedCode(raw, values.value, vue))
const copy = createTextClipboard()
</script>
<template>
  <details v-if="variants.length" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>
      {{ ru ? 'Пример без изменения компонента' : 'Try properties without editing' }}
    </summary>
    <div v-if="open" class="grid gap-2">
      <select
        v-model="selected"
        :aria-label="ru ? 'Вариант примера' : 'Example variant'"
        class="w-full"
      >
        <option v-for="item in variants" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <label v-for="[key, value] in values" :key="key"
        >{{ key }}
        <input
          class="w-full border"
          :value="value"
          maxlength="500"
          @input="changes.set(key, ($event.target as HTMLInputElement).value)"
        />
      </label>
      <button @click="reset">{{ ru ? 'Вернуть исходные свойства' : 'Reset properties' }}</button>
      <code v-if="sample" class="whitespace-pre-wrap break-all" data-test-id="example-code">{{
        sample
      }}</code>
      <p v-else role="alert">{{ ru ? 'Проверьте допустимые значения' : 'Check allowed values' }}</p>
      <button :disabled="!sample" @click="sample && copy(sample, vue ? 'Vue' : 'React')">
        {{ ru ? 'Скопировать пример' : 'Copy example' }}
      </button>
    </div>
  </details>
</template>
