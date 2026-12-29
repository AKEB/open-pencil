<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode, PrototypeAction as Action } from '@open-pencil/scene-graph'
import { formulaTypeOf } from '@open-pencil/scene-graph/variables'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'

import PrototypeExpression from './PrototypeExpression.vue'
import PrototypeMotion from './PrototypeMotion.vue'
const { actions, ru, targets, depth } = defineProps<{
  actions: Action[]
  ru: boolean
  targets: { frames: SceneNode[]; children: SceneNode[]; variants: SceneNode[] }
  depth: number
}>()
const emit = defineEmits<{ change: [actions: Action[]] }>()
const store = useEditorStore()
const language = computed(() => (ru ? 1 : 0))
const variables = useSceneComputed(() =>
  store.graph.getLiveVariables().filter((v) => formulaTypeOf(v.type))
)
const sets = useSceneComputed(() =>
  Array.from(store.graph.variableCollections.values()).filter((c) => c.modes.length)
)
const variable = (id?: string) => variables.value.find((v) => v.id === id)
const collection = (id?: string) => sets.value.find((v) => v.id === id)
const val = (e: Event) => (e.target as HTMLInputElement).value
const kinds = {
  SET_VARIABLE: ['Set variable', 'Задать переменную'],
  SET_VARIABLE_MODE: ['Set mode', 'Сменить режим'],
  CONDITIONAL: ['Condition', 'Условие'],
  NAVIGATE: ['Navigate', 'Перейти'],
  OVERLAY: ['Open overlay', 'Открыть поверх'],
  SWAP: ['Swap overlay', 'Заменить окно'],
  CLOSE: ['Close overlay', 'Закрыть окно'],
  SCROLL_TO: ['Scroll to', 'Прокрутить к'],
  SWAP_STATE: ['Change to', 'Сменить вариант'],
  BACK: ['Back', 'Назад'],
  URL: ['Open link', 'Открыть ссылку']
}

function choices(kind: string) {
  if (['NAVIGATE', 'OVERLAY', 'SWAP'].includes(kind)) return targets.frames
  if (kind === 'SWAP_STATE') return targets.variants
  if (kind === 'SCROLL_TO') return targets.children
  return null
}
function make(kind: string, id?: string): Action {
  if (kind === 'SET_VARIABLE') {
    const v = variable(id) ?? variables.value[0]
    return { kind, variableId: v.id, value: { aliasId: v.id } }
  }
  if (kind === 'SET_VARIABLE_MODE') {
    const c = collection(id) ?? sets.value[0]
    return { kind, collectionId: c.id, modeId: c.defaultModeId }
  }
  if (kind === 'CONDITIONAL')
    return { kind, branches: [{ condition: true, actions: [] }, { actions: [] }] }
  const list = choices(kind)
  return list ? { kind, target: list[0]?.id ?? '' } : { kind }
}
function action(j: number, patch: Partial<Action> | null, replace = false) {
  const next = [...actions]
  if (!patch) next.splice(j, 1)
  else next[j] = { ...(replace ? {} : next[j]), ...patch } as Action
  emit('change', next)
}
type Branch = NonNullable<Action['branches']>[number]
function branch(j: number, i: number, patch: Partial<Branch> | null) {
  const current = actions[j]?.branches
  if (!current) return
  const branches = [...current]
  if (!patch) branches.splice(i, 1)
  else branches[i] = { ...branches[i], ...patch }
  action(j, { branches })
}
function addBranch(j: number, otherwise = false) {
  const current = actions[j]?.branches
  if (!current) return
  const branches = [...current]
  if (otherwise) branches.push({ actions: [] })
  else
    branches.splice(
      branches.at(-1)?.condition === undefined ? branches.length - 1 : branches.length,
      0,
      { condition: false, actions: [] }
    )
  action(j, { branches })
}
</script>
<template>
  <div v-for="(a, j) in actions" :key="j" class="grid min-w-0 gap-1 border-t border-border pt-2">
    <div class="flex items-center gap-1">
      <select
        class="flex-1"
        data-test-id="prototype-action"
        :aria-label="ru ? 'Действие' : 'Action'"
        :value="a.kind"
        @change="action(j, make(val($event)), true)"
      >
        <option
          v-for="(name, k) in kinds"
          :key="k"
          :value="k"
          :disabled="
            (k === 'SET_VARIABLE' && !variables.length) ||
            (k === 'SET_VARIABLE_MODE' && !sets.length) ||
            (k === 'CONDITIONAL' && depth >= 6)
          "
        >
          {{ name[language] }}
        </option>
      </select>
      <button :aria-label="ru ? 'Удалить действие' : 'Remove action'" @click="action(j, null)">
        −
      </button>
    </div>
    <select
      v-if="choices(a.kind)"
      data-test-id="prototype-destination"
      :aria-label="ru ? 'Цель' : 'Destination'"
      :value="a.target ?? ''"
      @change="action(j, { target: val($event) })"
    >
      <option disabled value="">{{ ru ? 'Выберите цель' : 'Choose target' }}</option>
      <option v-for="f in choices(a.kind)" :key="f.id" :value="f.id">{{ f.name }}</option>
    </select>
    <input
      v-if="a.kind === 'URL'"
      type="url"
      placeholder="https://"
      :value="a.url"
      @change="action(j, { url: val($event).trim() })"
    />
    <template v-if="a.kind === 'SET_VARIABLE'">
      <select
        data-test-id="logic-variable"
        :aria-label="ru ? 'Переменная' : 'Variable'"
        :value="a.variableId"
        @change="action(j, make(a.kind, val($event)), true)"
      >
        <option v-for="v in variables" :key="v.id" :value="v.id">
          {{ collection(v.collectionId)?.name }} / {{ v.name }}
        </option>
      </select>
      <PrototypeExpression
        v-if="variable(a.variableId)"
        :type="formulaTypeOf(variable(a.variableId)?.type)!"
        :ru="ru"
        :value="a.value"
        @change="action(j, { value: $event })"
      />
      <span v-else role="alert">{{ ru ? 'Переменная удалена' : 'Missing variable' }}</span>
    </template>
    <template v-if="a.kind === 'SET_VARIABLE_MODE'">
      <select
        data-test-id="logic-collection"
        :aria-label="ru ? 'Коллекция' : 'Collection'"
        :value="a.collectionId"
        @change="action(j, make(a.kind, val($event)), true)"
      >
        <option v-for="c in sets" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select>
      <select
        data-test-id="logic-mode"
        :aria-label="ru ? 'Режим' : 'Mode'"
        :value="a.modeId"
        @change="action(j, { modeId: val($event) })"
      >
        <option v-for="m in collection(a.collectionId)?.modes" :key="m.modeId" :value="m.modeId">
          {{ m.name }}
        </option>
      </select>
      <span
        v-if="!collection(a.collectionId)?.modes.some((m) => m.modeId === a.modeId)"
        role="alert"
        >{{ ru ? 'Режим недоступен' : 'Missing mode' }}</span
      >
    </template>
    <template v-if="a.kind === 'CONDITIONAL'">
      <div
        v-for="(b, h) in a.branches"
        :key="h"
        class="grid min-w-0 gap-1 border-s-2 border-accent ps-1"
      >
        <div class="flex items-center justify-between">
          <strong>{{
            !h
              ? ru
                ? 'Если'
                : 'If'
              : b.condition === undefined
                ? ru
                  ? 'Иначе'
                  : 'Else'
                : ru
                  ? 'Иначе если'
                  : 'Else if'
          }}</strong>
          <button
            v-if="h"
            :aria-label="ru ? 'Удалить ветку' : 'Remove branch'"
            @click="branch(j, h, null)"
          >
            ×
          </button>
        </div>
        <PrototypeExpression
          v-if="b.condition !== undefined"
          type="BOOLEAN"
          :value="b.condition"
          :ru="ru"
          @change="branch(j, h, { condition: $event })"
        />
        <PrototypeActions
          :actions="b.actions"
          :targets="targets"
          :ru="ru"
          :depth="depth + 1"
          @change="branch(j, h, { actions: $event })"
        />
      </div>
      <button class="text-start text-accent" @click="addBranch(j)">
        + {{ ru ? 'Иначе если' : 'Else if' }}
      </button>
      <button
        v-if="a.branches?.at(-1)?.condition !== undefined"
        class="text-start text-accent"
        @click="addBranch(j, true)"
      >
        + {{ ru ? 'Иначе' : 'Else' }}
      </button>
    </template>
    <PrototypeMotion
      v-if="['OVERLAY', 'SWAP', 'NAVIGATE', 'SWAP_STATE'].includes(a.kind)"
      :ru="ru"
      :value="a"
      @change="action(j, $event)"
    />
  </div>
  <button class="text-start text-accent" @click="action(actions.length, make('BACK'), true)">
    + {{ ru ? 'Действие' : 'Action' }}
  </button>
</template>
