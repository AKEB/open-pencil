<script setup lang="ts">
import { computed } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { screens } from '@/app/editor/handoff/prototype'

import PrototypeActions from './PrototypeActions.vue'
import PrototypeMotion from './PrototypeMotion.vue'
const {
  id: nodeId,
  owner: ownerId,
  editable,
  ru
} = defineProps<{ id: string; owner: string; ru: boolean; editable: boolean }>()
const store = useEditorStore()
type Rule = SceneNode['prototypeRules'][number]

const triggers = {
  ON_CLICK: ['Click', 'Клик'],
  ON_HOVER: ['Hover', 'Наведение'],
  MOUSE_DOWN: ['Pointer down', 'Кнопка нажата'],
  MOUSE_UP: ['Release', 'Отпускание'],
  GAMEPAD_BUTTON: ['Controller', 'Геймпад'],
  ON_PRESS: ['Press', 'Нажатие'],
  MOUSE_ENTER: ['Enter', 'Вход курсора'],
  MOUSE_LEAVE: ['Leave', 'Выход курсора'],
  DRAG: ['Drag', 'Перетаскивание'],
  ON_KEY_DOWN: ['Key', 'Клавиша'],
  AFTER_TIMEOUT: ['After delay', 'После задержки']
}
const data = useSceneComputed(() => {
  const n = store.graph.getNode(nodeId)
  return {
    rules: n?.prototypeRules ?? [],
    motion: n?.prototypeMotion,
    target: n?.prototypeClick,
    fixed: n?.prototypeFixed,
    sticky: n?.pluginData.some(
      (p) => p.pluginId === 'mglabs-handoff' && p.key === 'sticky' && p.value === '1'
    ),
    overlay: n?.prototypeOverlay ?? { anchor: 'CENTER', outside: true, dim: 0.4 }
  }
})
const targets = useSceneComputed(() => {
  const g = store.graph
  const children: SceneNode[] = []
  function visit(id: string) {
    for (const n of g.getChildren(id))
      if (n.visible) {
        children.push(n)
        visit(n.id)
      }
  }
  visit(ownerId)
  let owner = g.getNode(nodeId)
  while (owner && !['INSTANCE', 'COMPONENT'].includes(owner.type))
    owner = g.getNode(owner.parentId ?? '')
  const master = owner?.componentId ? g.getNode(owner.componentId) : owner
  const parent = g.getNode(master?.parentId ?? '')
  return {
    frames: screens(g, store.state.currentPageId).filter((f) => f.id !== ownerId),
    children,
    variants:
      parent?.type === 'COMPONENT_SET'
        ? g.getChildren(parent.id).filter((n) => n.type === 'COMPONENT')
        : []
  }
})
function sticky() {
  const n = store.graph.getNode(nodeId)
  if (!n) return
  const pluginData = n.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'sticky'
  )
  if (!data.value.sticky) pluginData.push({ pluginId: 'mglabs-handoff', key: 'sticky', value: '1' })
  save({ pluginData })
}
function save(patch: Partial<SceneNode>) {
  if (editable) store.updateNodeWithUndo(nodeId, patch, 'Edit interaction')
}
function edit(i: number, patch: Partial<Rule> | null) {
  const rules = [...data.value.rules]
  if (!patch) rules.splice(i, 1)
  else rules[i] = { ...(rules[i] ?? { ruleId: crypto.randomUUID() }), ...patch }
  save({ prototypeRules: rules })
}
function overlay(patch: Partial<NonNullable<SceneNode['prototypeOverlay']>>) {
  save({ prototypeOverlay: { ...data.value.overlay, ...patch } })
}
function val(e: Event) {
  return (e.target as HTMLInputElement).value
}
const language = computed(() => (ru ? 1 : 0))
function changeTrigger(i: number, trigger: string) {
  if (trigger === 'GAMEPAD_BUTTON') edit(i, { trigger, key: 0 })
  else if (trigger === 'ON_KEY_DOWN') edit(i, { trigger, key: 13 })
  else edit(i, { trigger })
}
</script>
<template>
  <fieldset :disabled="!editable" class="grid min-w-0 gap-2">
    <PrototypeMotion
      v-if="data.target"
      :ru="ru"
      :value="data.motion"
      @change="save({ prototypeMotion: $event })"
    />
    <div class="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
      <strong>{{ ru ? 'Взаимодействия' : 'Interactions' }}</strong>
      <button
        data-test-id="prototype-add-rule"
        class="rounded bg-accent px-2 py-1 text-white"
        @click="
          edit(data.rules.length, {
            trigger:
              data.target || data.rules.some((r) => r.trigger === 'ON_CLICK')
                ? 'MOUSE_ENTER'
                : 'ON_CLICK',
            actions: [{ kind: 'OVERLAY', target: targets.frames[0]?.id ?? '' }]
          })
        "
      >
        + {{ ru ? 'Добавить' : 'Add' }}
      </button>
    </div>
    <div
      v-for="(r, i) in data.rules"
      :key="i"
      class="grid min-w-0 gap-2 rounded border border-border p-2"
    >
      <div class="flex items-center gap-2">
        <select
          class="flex-1"
          data-test-id="prototype-trigger"
          :aria-label="ru ? 'Событие' : 'Trigger'"
          :value="r.trigger"
          @change="changeTrigger(i, val($event))"
        >
          <option v-for="(name, k) in triggers" :key="k" :value="k">{{ name[language] }}</option>
        </select>
        <button
          :aria-label="ru ? 'Удалить взаимодействие' : 'Remove interaction'"
          @click="edit(i, null)"
        >
          ×
        </button>
      </div>
      <label v-if="r.trigger === 'AFTER_TIMEOUT'"
        >{{ ru ? 'Задержка, мс' : 'Delay, ms' }}
        <input
          type="number"
          min="100"
          max="600000"
          class="w-20"
          :value="r.delay ?? 800"
          @change="edit(i, { delay: Math.min(600000, Math.max(100, Number(val($event)))) })"
        />
      </label>
      <input
        v-if="r.trigger === 'ON_KEY_DOWN'"
        readonly
        :value="
          (
            {
              13: ru ? 'Ввод' : 'Enter',
              32: ru ? 'Пробел' : 'Space',
              37: ru ? '← · Крестовина / L' : '← · D-pad / L',
              38: ru ? '↑ · Крестовина / L' : '↑ · D-pad / L',
              39: ru ? '→ · Крестовина / L' : '→ · D-pad / L',
              40: '↓'
            } as Record<number, string>
          )[r.key ?? 13] ?? String.fromCharCode(r.key ?? 13)
        "
        @keydown.prevent.stop="edit(i, { key: $event.keyCode })"
      />
      <label v-if="r.trigger === 'GAMEPAD_BUTTON'"
        >{{ ru ? 'Кнопка геймпада' : 'Controller button' }}
        <select :value="r.key ?? 0" @change="edit(i, { key: Number(val($event)) })">
          <option
            v-for="(label, index) in [
              'A / ×',
              'B / ○',
              'X / □',
              'Y / △',
              'L1',
              'R1',
              'L2',
              'R2',
              ru ? 'Выбор' : 'Select',
              ru ? 'Старт' : 'Start',
              'L3',
              'R3',
              ru ? '↑ · Крестовина / L' : '↑ · D-pad / L',
              ru ? '↓ · Крестовина / L' : '↓ · D-pad / L',
              ru ? '← · Крестовина / L' : '← · D-pad / L',
              ru ? '→ · Крестовина / L' : '→ · D-pad / L',
              ru ? 'Главная' : 'Home'
            ]"
            :key="index"
            :value="index"
          >
            {{ label }}
          </option>
        </select></label
      >
      <PrototypeActions
        :actions="r.actions"
        :ru="ru"
        :targets="targets"
        :depth="0"
        @change="edit(i, $event.length ? { actions: $event } : null)"
      />
    </div>
    <details v-if="nodeId === ownerId">
      <summary class="cursor-pointer">{{ ru ? 'Параметры окна' : 'Overlay settings' }}</summary>
      <div class="mt-2 grid gap-2">
        <select
          :aria-label="ru ? 'Положение окна' : 'Overlay position'"
          :value="data.overlay.anchor"
          @change="overlay({ anchor: val($event) })"
        >
          <option
            v-for="(name, k) in {
              CENTER: 'По центру',
              TOP_LEFT: 'Сверху слева',
              TOP_CENTER: 'Сверху по центру',
              TOP_RIGHT: 'Сверху справа',
              BOTTOM_LEFT: 'Снизу слева',
              BOTTOM_CENTER: 'Снизу по центру',
              BOTTOM_RIGHT: 'Снизу справа',
              MANUAL: 'Вручную'
            }"
            :key="k"
            :value="k"
          >
            {{ ru ? name : k.toLowerCase().replace('_', ' ') }}
          </option>
        </select>
        <template v-if="data.overlay.anchor === 'MANUAL'">
          <label v-for="axis in ['x', 'y'] as const" :key="axis"
            >{{ axis.toUpperCase() }} {{ ru ? 'пикс.' : 'px' }}
            <input
              type="number"
              class="w-20"
              :value="data.overlay.position?.[axis] ?? 0"
              @change="
                overlay({
                  position: {
                    x: 0,
                    y: 0,
                    ...data.overlay.position,
                    [axis]: Number(val($event)) || 0
                  }
                })
              "
            />
          </label>
        </template>
        <label
          >{{ ru ? 'Затемнение' : 'Dim' }} {{ Math.round(data.overlay.dim * 100) }}%
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            :value="data.overlay.dim"
            @change="overlay({ dim: Number(val($event)) })"
        /></label>
        <label
          ><input
            type="checkbox"
            :checked="data.overlay.outside"
            @change="overlay({ outside: !data.overlay.outside })"
          />
          {{ ru ? 'Закрывать по клику снаружи' : 'Dismiss on outside click' }}</label
        >
      </div>
    </details>
    <label v-else
      ><input
        type="checkbox"
        :checked="data.fixed"
        @change="save({ prototypeFixed: !data.fixed })"
      />
      {{ ru ? 'Закрепить при прокрутке' : 'Fix while scrolling' }}</label
    >
    <label v-if="nodeId !== ownerId && !data.fixed"
      ><input type="checkbox" :checked="data.sticky" @change="sticky" />{{
        ru ? 'Прилипать к верхнему краю' : 'Sticky top'
      }}</label
    >
  </fieldset>
</template>
