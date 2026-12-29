<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { orderKeyBetween } from '@open-pencil/scene-graph/order-keys'
import { useLocale } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { diagnosePrototype, type Issue } from '@/app/editor/handoff/diagnostics'
import { asField, inputSlot, isField } from '@/app/editor/handoff/fields'
import { field as handoffField } from '@/app/editor/handoff/measure'
import {
  screens,
  prototypeIndex,
  moveFlow,
  ruleConnection,
  wireConnection,
  setConnection
} from '@/app/editor/handoff/prototype'
import { handoff } from '@/app/editor/handoff/rollout'
import { focusNodes } from '@/app/editor/selection/focus'
import Tip from '@/components/ui/overlay/Tip.vue'
import handoffPanelTheme from '@/theme/panel/handoff'

import LocalAssistant from './LocalAssistant.vue'
import OrderForm from './OrderForm.vue'
import PaintAssistant from './PaintAssistant.vue'
import PrototypeMedia from './PrototypeMedia.vue'
import PrototypeRules from './PrototypeRules.vue'
import PrototypeTable from './PrototypeTable.vue'
import ShareFlow from './ShareFlow.vue'
import TimelinePanel from './TimelinePanel.vue'
const store = useEditorStore()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const editable = computed(() => handoff.edit && resolveEditorProfile(store.state).edits)
const index = useSceneComputed(() => prototypeIndex(store.graph, store.state.currentPageId))
const checking = ref(false)
const diagnostics = useSceneComputed(() =>
  checking.value ? diagnosePrototype(store.graph, store.state.currentPageId) : []
)
const labels: Record<Issue, [string, string]> = {
  opaque: [
    'Preserved raw records. Check references before copying.',
    'Исходные записи без редактирования. Проверьте ссылки перед копированием.'
  ],
  variable: ['Missing variable', 'Переменная недоступна'],
  mode: ['Missing mode', 'Режим недоступен'],
  url: ['Invalid URL', 'Недопустимая ссылка'],
  target: ['Missing destination', 'Цель не найдена'],
  formula: ['Invalid expression', 'Ошибка выражения']
}
const incoming = computed(() => index.value.incoming.get(selected.value?.id ?? '') ?? [])
const frames = useSceneComputed(() =>
  screens(store.graph, store.state.currentPageId).map((n) => ({
    id: n.id,
    name: n.name,
    start: n.prototypeStart
  }))
)
function toggleField() {
  const n = store.graph.getNode(selected.value?.id ?? '')
  if (!editable.value || !n || n.locked || n.type !== 'RECTANGLE') return
  store.updateNodeWithUndo(n.id, { pluginData: asField(n, !isField(n)) }, 'Prototype text input')
}
function linkField(event: Event) {
  const n = store.graph.getNode(selected.value?.id ?? '')
  if (!editable.value || !n || n.locked || !isField(n)) return
  const slot = Number((event.target as HTMLSelectElement).value)
  store.updateNodeWithUndo(n.id, { pluginData: asField(n, true, slot) }, 'Link prototype input')
}
function componentOwner(id: string) {
  let n = store.graph.getNode(id)
  while (n && n.type !== 'COMPONENT') n = store.graph.getNode(n.parentId ?? '')
  return n?.id
}
const selected = useSceneComputed(() => {
  const [id] = store.state.selectedIds
  const node = store.graph.getNode(id)
  if (!node || store.state.selectedIds.size !== 1) return
  return {
    id,
    name: node.name,
    rectangular: node.type === 'RECTANGLE' && !node.locked,
    slot: inputSlot(node),
    input:
      node.type === 'RECTANGLE' && !node.locked && !handoffField(node, 'records')
        ? isField(node)
        : undefined,
    scroll: node.prototypeScroll,
    frame: node.type === 'FRAME' || node.type === 'COMPONENT',
    target: node.prototypeClick,
    hasClick: node.prototypeRules?.some((r) => r.trigger === 'ON_CLICK'),
    start: node.prototypeStart,
    component: componentOwner(node.id),
    isScreen: frames.value.some((f) => f.id === id)
  }
})
const batch = useSceneComputed(() => {
  const ids = [...store.state.selectedIds]
  if (ids.length < 2 || !editable.value) return
  const nodes = ids.map((id) => store.graph.getNode(id))
  if (
    nodes.some(
      (n) =>
        !n ||
        !index.value.owners.has(n.id) ||
        n.locked ||
        (n.prototypeRules?.some((r) => r.trigger === 'ON_CLICK') && !ruleConnection(n))
    )
  )
    return
  return {
    ids,
    targets: frames.value.filter((f) => !ids.some((id) => index.value.owners.get(id) === f.id))
  }
})
function connectAll(event: Event) {
  const input = event.target as HTMLSelectElement
  const target = input.value
  input.value = ''
  const selection = batch.value
  if (!selection?.targets.some((f) => f.id === target)) return
  store.undo.runBatch('Connect selected layers', () => {
    for (const id of selection.ids) wireConnection(store, id, target)
  })
}
const screen = defineModel<string>('selectedFlow', { default: '' })
const emit = defineEmits<{ playFlow: [id: string] }>()
const first = computed(
  () =>
    frames.value.find((f) => f.id === screen.value) ??
    frames.value.find((f) => f.id === index.value.flows[0]?.id) ??
    frames.value.find((f) => f.id === selected.value?.id) ??
    frames.value[0]
)
function update(key: 'prototypeClick' | 'prototypeStart', value: string) {
  if (!selected.value || !editable.value) return
  const id = selected.value.id
  if (key === 'prototypeClick') return setConnection(store, id, value || null)
  const name = value.trim() || null
  if (name === selected.value.start) return
  const position = name
    ? (store.graph.getNode(id)?.prototypePosition ??
      orderKeyBetween(index.value.flows.at(-1)?.position ?? '!', null))
    : null
  store.updateNodeWithUndo(id, { prototypeStart: name, prototypePosition: position }, 'Edit flow')
  if (name) screen.value = id
  else if (screen.value === id) screen.value = ''
}
function changeAxis(event: Event) {
  if (!selected.value?.frame || !editable.value) return
  const input = (event.target as HTMLSelectElement).value
  if (
    input !== '' &&
    input !== 'NONE' &&
    input !== 'VERTICAL' &&
    input !== 'HORIZONTAL' &&
    input !== 'BOTH'
  )
    return
  store.updateNodeWithUndo(
    selected.value.id,
    { prototypeScroll: input || null },
    'Change scrolling direction'
  )
}
function chooseFlow(id: string) {
  screen.value = id
  focusNodes(store, [id])
}
const styles = tv(handoffPanelTheme)()
</script>
<template>
  <section data-test-id="prototype-panel" :class="styles.root()">
    <p v-if="!handoff.edit" class="p-3 text-muted">
      {{
        ru
          ? 'Редактирование прототипов отключено в этой сборке'
          : 'Prototype editing is disabled in this build'
      }}
    </p>

    <div :class="styles.section()">
      <h3 :class="styles.title()">{{ ru ? 'Просмотр сценария' : 'Present flow' }}</h3>
      <template v-if="first">
        <select
          data-test-id="prototype-start"
          :aria-label="ru ? 'Начальный экран' : 'Start screen'"
          :value="first.id"
          @change="screen = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="f in frames" :key="f.id" :value="f.id">
            {{ f.start ? '▶ ' + f.start + ' · ' : '' }}{{ f.name }}
          </option>
        </select>
        <button
          class="rounded bg-accent px-3 py-2 font-medium text-white"
          v-if="handoff.play"
          data-test-id="prototype-play"
          @click="emit('playFlow', first.id)"
        >
          ▶ {{ ru ? 'Запустить' : 'Present' }}
        </button>
        <div v-if="index.flows.length" class="grid gap-1">
          <div v-for="(flow, i) in index.flows" :key="flow.id" class="flex items-center gap-1">
            <Tip as-child :label="flow.name"
              ><button
                data-test-id="prototype-flow"
                class="flex-1 truncate py-1 text-start hover:text-accent"
                @click="chooseFlow(flow.id)"
              >
                {{ i + 1 }} · {{ flow.name }}
              </button></Tip
            >
            <template v-if="editable && index.flows.length > 1">
              <button
                class="px-1 disabled:opacity-25"
                :aria-label="ru ? 'Выше' : 'Move up'"
                :disabled="!i"
                @click="moveFlow(store, i, -1)"
              >
                ↑
              </button>
              <button
                class="px-1 disabled:opacity-25"
                :aria-label="ru ? 'Ниже' : 'Move down'"
                :disabled="i === index.flows.length - 1"
                @click="moveFlow(store, i, 1)"
              >
                ↓
              </button>
            </template>
          </div>
        </div>
        <ShareFlow v-if="editable && handoff.assets" :key="first.id" :start="first.id" :ru="ru" />
      </template>
      <p v-else class="text-muted">
        {{ ru ? 'Добавьте фрейм на страницу' : 'Add a frame to the page' }}
      </p>
    </div>
    <div
      v-if="batch || first || selected?.component || incoming.length || index.broken.length"
      :class="styles.section()"
    >
      <label v-if="batch" class="grid gap-2 pt-2"
        >{{ ru ? 'Переход по клику для слоёв' : 'Click destination for layers' }} ·
        {{ batch.ids.length }}
        <select data-test-id="batch-target" class="bg-panel" @change="connectAll">
          <option value="">{{ ru ? 'Выберите экран' : 'Select screen' }}</option>
          <option v-for="frame in batch.targets" :key="frame.id" :value="frame.id">
            {{ frame.name }}
          </option>
        </select></label
      >
      <template v-if="selected && (first || selected.component)">
        <strong :class="styles.title()">{{ selected.name }}</strong>
        <label v-if="selected.frame" class="grid gap-2">
          {{ ru ? 'Прокрутка' : 'Scrolling' }}
          <select
            data-test-id="prototype-scroll"
            :value="selected.scroll ?? ''"
            :disabled="!editable"
            @change="changeAxis"
          >
            <option value="">{{ ru ? 'Автоматически' : 'Automatic' }}</option>
            <option value="NONE">{{ ru ? 'Без прокрутки' : 'None' }}</option>
            <option value="HORIZONTAL">{{ ru ? 'По горизонтали' : 'Horizontal' }}</option>
            <option value="VERTICAL">{{ ru ? 'По вертикали' : 'Vertical' }}</option>
            <option value="BOTH">{{ ru ? 'В обе стороны' : 'Both axes' }}</option>
          </select>
        </label>
        <label v-if="selected.isScreen" class="grid gap-2"
          >{{ ru ? 'Название сценария' : 'Flow starting point' }}
          <input
            :key="selected.id"
            data-test-id="prototype-name"
            class="min-w-0 rounded border border-border bg-transparent p-2"
            :disabled="!editable"
            :placeholder="ru ? 'Не задано' : 'No starting point'"
            :value="selected.start ?? ''"
            maxlength="160"
            @change="update('prototypeStart', ($event.target as HTMLInputElement).value)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
        /></label>
        <label
          v-if="index.owners.has(selected.id) && (!selected.hasClick || selected.target)"
          class="grid gap-2"
          >{{ ru ? 'По клику' : 'On click' }}
          <select
            data-test-id="prototype-target"
            class="min-w-0 rounded border border-border bg-panel p-2"
            :value="selected.target ?? ''"
            :disabled="!editable"
            @change="update('prototypeClick', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ ru ? 'Нет действия' : 'None' }}</option>
            <option value="back">← {{ ru ? 'Назад' : 'Back' }}</option>
            <option
              v-if="
                selected.target &&
                selected.target !== 'back' &&
                !frames.some((f) => f.id === selected?.target)
              "
              disabled
              :value="selected.target"
            >
              {{ ru ? 'Цель недоступна' : 'Unavailable destination' }}
            </option>
            <option
              v-for="f in frames"
              :key="f.id"
              :value="f.id"
              :disabled="f.id === index.owners.get(selected.id)"
            >
              → {{ f.name }}
            </option>
          </select></label
        >
        <PrototypeRules
          v-if="index.owners.has(selected.id) || selected.component"
          :key="selected.id"
          :id="selected.id"
          :owner="index.owners.get(selected.id) ?? selected.component!"
          :ru="ru"
          :editable="editable"
        />
        <p v-if="editable && index.owners.has(selected.id)" class="text-muted">
          {{
            ru
              ? 'Потяните за точку на правой границе слоя к целевому фрейму.'
              : 'Drag the dot on the right edge of the layer to a destination frame.'
          }}
        </p>
      </template>
      <p v-else-if="first && !batch" class="pt-2 text-muted">
        {{
          ru ? 'Выберите один слой для настройки перехода' : 'Select one layer to add a connection'
        }}
      </p>
      <template v-if="incoming.length">
        <strong class="border-t border-border pt-3"
          >{{ ru ? 'Входящие связи' : 'Incoming links' }} · {{ incoming.length }}</strong
        >
        <button
          v-for="link in incoming"
          :key="link.source"
          data-test-id="prototype-incoming"
          class="shrink-0 break-words text-start text-accent"
          @click="focusNodes(store, [link.source])"
        >
          ↗ {{ link.label }}
        </button>
      </template>
      <template v-if="index.broken.length">
        <strong class="border-t border-border pt-3"
          >{{ ru ? 'Цель недоступна' : 'Unavailable destination' }} ·
          {{ index.broken.length }}</strong
        >
        <button
          v-for="link in index.broken"
          :key="link.source"
          class="shrink-0 break-words text-start text-accent"
          @click="focusNodes(store, [link.source])"
        >
          {{ link.label }}
        </button>
      </template>
    </div>
    <div v-if="first && editable && selected" :class="styles.tools()">
      <h3 :class="styles.title()">{{ ru ? 'Настройки слоя' : 'Layer settings' }}</h3>
      <PrototypeTable
        v-if="editable && selected?.rectangular && !selected.input"
        :key="selected.id"
        :id="selected.id"
        :ru="ru"
      />
      <TimelinePanel
        v-if="editable && selected"
        :key="'motion-' + selected.id"
        :id="selected.id"
        :ru="ru"
      />
      <label v-if="editable && selected?.input !== undefined">
        <input
          type="checkbox"
          data-test-id="prototype-input"
          :checked="selected.input"
          @change="toggleField"
        />
        {{ ru ? 'Тестовый ввод текста без сохранения' : 'Demo text input without saving' }}
      </label>
      <label v-if="editable && selected?.input" class="grid gap-1">
        {{ ru ? 'Повторить значение на других экранах' : 'Reuse value on other screens' }}
        <select data-test-id="prototype-slot" :value="selected.slot" @change="linkField">
          <option value="0">{{ ru ? 'Не связывать' : 'Independent' }}</option>
          <option v-for="n in 32" :key="n" :value="n">{{ ru ? 'Поле' : 'Field' }} {{ n }}</option>
        </select>
        <small>{{
          ru
            ? 'Одинаковый номер связывает поля в плеере и HTML. В Cloud значения не переносятся.'
            : 'Matching numbers link fields in preview and HTML. Cloud keeps screens separate.'
        }}</small>
      </label>
      <PrototypeMedia
        v-if="editable && selected?.isScreen"
        :id="selected.id"
        :key="'media-' + selected.id"
        :frames="frames"
        :ru="ru"
      />
    </div>
    <div :class="styles.tools()">
      <h3 :class="styles.title()">{{ ru ? 'Инструменты' : 'Tools' }}</h3>
      <button
        data-test-id="prototype-audit"
        class="mb-2 text-start"
        :aria-expanded="checking"
        @click="checking = !checking"
      >
        {{ ru ? 'Проверить страницу' : 'Check page' }}
        <span v-if="checking"> · {{ diagnostics.length }}</span>
      </button>
      <template v-if="checking">
        <p v-if="!diagnostics.length" class="text-muted">
          {{ ru ? 'Проблем со ссылками не найдено' : 'No reference issues found' }}
        </p>
        <button
          v-for="d in diagnostics"
          :key="d.id + d.kind"
          class="text-start break-words"
          @click="focusNodes(store, [d.id])"
        >
          <span class="text-accent">{{ d.name }}</span> · {{ labels[d.kind][ru ? 1 : 0] }}
        </button>
      </template>
      <OrderForm v-if="editable" :ru="ru" />
      <PaintAssistant
        v-if="editable && selected && handoff.assets"
        :key="'paint-' + selected.id"
        :id="selected.id"
        :ru="ru"
      />
      <LocalAssistant v-if="editable" :ru="ru" />
    </div>
  </section>
</template>
