<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { createTextClipboard } from '@/app/editor/clipboard/text'
import { mappingTarget, linkedCode } from '@/app/editor/handoff/mapping'
import { field } from '@/app/editor/handoff/measure'

import CompanyLibrary from './CompanyLibrary.vue'
import GitHubLibrary from './GitHubLibrary.vue'
import MappingPlayground from './MappingPlayground.vue'
const { id, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const data = useSceneComputed(() => {
  const node = store.graph.getNode(id)
  return node ? mappingTarget(store.graph, node) : undefined
})
const saved = computed(() => data.value && field(data.value.target, 'mapping'))
const raw = ref(''),
  vue = ref(false)
const writable = computed(() => handoffProfile(store.state).annotate)
watch(
  saved,
  (value) => {
    raw.value =
      value ??
      JSON.stringify(
        { version: 1, from: '@company/ui', name: 'Button', props: { label: '$name' } },
        null,
        2
      )
  },
  { immediate: true }
)
const code = computed(() => data.value && linkedCode(raw.value, data.value.values, vue.value))
const copy = createTextClipboard()
function save(value: string | null) {
  if (data.value && writable.value)
    store.writeHandoff([{ id: data.value.target.id, key: 'mapping', value }])
}
</script>
<template>
  <details v-if="data && (saved || writable)" class="shrink-0 border-b border-border p-3">
    <summary class="cursor-pointer">
      {{ ru ? 'Компонент в коде' : 'Code mapping' }} · {{ data.target.name }}
    </summary>
    <div class="mt-2 grid grid-cols-1 gap-2">
      <GitHubLibrary v-if="writable" :ru="ru" />
      <CompanyLibrary v-if="writable" :ru="ru" /><template v-if="writable"
        ><small
          >{{ ru ? 'Свойства' : 'Properties' }} · {{ [...data.values.keys()].join(', ') }}</small
        >
        <textarea
          v-model="raw"
          aria-label="JSON"
          class="rounded border border-border bg-panel p-2 font-mono"
          rows="7"
        />
        <button :disabled="!code" @click="save(raw)">
          {{ ru ? 'Привязать компонент' : 'Map component' }}
        </button>
        <button v-if="saved" @click="save(null)">
          {{ ru ? 'Удалить привязку' : 'Remove mapping' }}
        </button></template
      >
      <MappingPlayground :id="id" :raw="raw" :vue="vue" :ru="ru" />
      <template v-if="code && (saved || raw)"
        ><label><input v-model="vue" type="checkbox" /> Vue</label>
        <pre class="select-text whitespace-pre-wrap break-all">{{ code }}</pre>
        <button @click="copy(code, vue ? 'Vue' : 'React')">
          {{ ru ? 'Копировать' : 'Copy' }}
        </button></template
      >
      <p v-else>{{ ru ? 'Проверьте JSON и имена свойств' : 'Check JSON and property names' }}</p>
    </div>
  </details>
</template>
