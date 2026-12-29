<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { VariableFormulaNode } from '@open-pencil/scene-graph'
import {
  parsePrototypeExpression,
  printFormula,
  variableFormulaReference,
  formulaTypeOf,
  type FormulaValueType
} from '@open-pencil/scene-graph/variables'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
const {
  value: expression,
  type,
  ru
} = defineProps<{ value?: VariableFormulaNode; type: FormulaValueType; ru: boolean }>()
const emit = defineEmits<{ change: [value: VariableFormulaNode] }>()
const store = useEditorStore()
const typeLabel = computed(() =>
  ru
    ? { COLOR: 'Цвет', FLOAT: 'Число', STRING: 'Строка', BOOLEAN: 'Логическое значение' }[type]
    : type
)
const text = ref('')
const error = ref('')
const vars = useSceneComputed(() =>
  store.graph.getLiveVariables().filter((v) => formulaTypeOf(v.type))
)
const name = (id: string) => variableFormulaReference(store.graph, id)
const source = useSceneComputed(() =>
  expression === undefined
    ? ''
    : printFormula(expression, name, {
        type: (id) => formulaTypeOf(store.graph.variables.get(id)?.type)
      })
)
function validate(commit = false) {
  try {
    const value = parsePrototypeExpression(store.graph, text.value, type)
    error.value = ''
    if (commit && text.value !== source.value) emit('change', value)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Invalid expression'
  }
}
watch(
  [source, () => type],
  () => {
    text.value = source.value
    validate()
  },
  { immediate: true }
)
function revert() {
  text.value = source.value
  validate()
}
function insert(e: Event) {
  const field = e.target as HTMLSelectElement
  text.value = name(field.value)
  field.value = ''
  validate(true)
}
</script>
<template>
  <div class="grid min-w-0 gap-1">
    <input
      v-model="text"
      data-test-id="prototype-expression"
      class="w-full font-mono"
      :aria-invalid="!!error"
      :aria-label="typeLabel"
      @input="validate()"
      @change="validate(true)"
      @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
      @keydown.esc.stop="revert"
    />
    <select v-if="vars.length" value="" @change="insert">
      <option value="" disabled>
        {{ ru ? 'Взять значение' : 'Use variable' }} · {{ typeLabel }}
      </option>
      <option v-for="v in vars" :key="v.id" :value="v.id">{{ name(v.id) }}</option>
    </select>
    <span v-if="error" role="alert" class="break-words text-error"
      >{{ ru ? 'Не сохранено. ' : '' }}{{ error }}</span
    >
  </div>
</template>
