<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import {
  auditLinkedStyles,
  auditPalette,
  resolveFinding
} from '@/app/editor/design-check/colour-variables'
import { focusNodes } from '@/app/editor/selection/focus'

const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const store = useEditorStore()
const exceptions = ref(false)
const items = ref<ReturnType<typeof auditPalette>>()
const links = ref<ReturnType<typeof auditLinkedStyles>>([])
const stale = ref(false)
watch([() => store.graph, () => store.state.currentPageId], () => {
  links.value = []
  items.value = undefined
  stale.value = false
})
function scan(ignored = false) {
  exceptions.value = ignored
  stale.value = false
  links.value = ignored ? [] : auditLinkedStyles(store.graph, store.state.currentPageId)
  items.value = auditPalette(store.graph, store.state.currentPageId, ignored)
}
function resolve(
  item: ReturnType<typeof auditPalette>[number],
  action: 'ignore' | 'restore' | 'bind'
) {
  const changed = resolveFinding(store, item, action)
  scan(exceptions.value)
  stale.value = !changed
}
</script>
<template>
  <details class="max-h-60 shrink-0 overflow-auto px-3 py-1 text-xs">
    <summary>{{ ru ? 'Проверка стилей и размеров' : 'Check styles and sizes' }}</summary>
    <p>
      {{
        ru
          ? 'До 100 предложений для заливок, обводок, размеров и кегля. Для чисел укажите область применения переменной.'
          : 'Up to 100 suggestions for fills, strokes, dimensions and font size. Assign a scope to numeric tokens.'
      }}
    </p>
    <div class="flex justify-between">
      <button @click="scan()">{{ ru ? 'Проверить страницу' : 'Check page' }}</button>
      <button @click="scan(true)">{{ ru ? 'Исключения' : 'Exceptions' }}</button>
    </div>
    <span v-if="stale" role="alert">{{
      ru ? 'Слой изменён. Список обновлён.' : 'Layer changed. List refreshed.'
    }}</span>
    <strong v-if="links.length">{{
      ru ? 'Связанные стили для проверки (до 100)' : 'Review linked styles (up to 100)'
    }}</strong>
    <button
      v-for="link in links"
      :key="link.id + link.path"
      class="grid gap-1 border-t border-border py-1 text-start"
      @click="focusNodes(store, [link.id])"
    >
      <span>{{ link.name }} · {{ link.path }} · {{ link.style }}</span>
      <span v-if="link.missing">{{
        ru ? 'В документе нет определения' : 'Definition unavailable in this file'
      }}</span>
      <span v-else>{{
        ru ? 'Локальное значение отличается от стиля' : 'Local value differs from style'
      }}</span>
    </button>
    <p v-if="items && !items.length && !links.length">
      {{
        ru
          ? 'Нет предложений. Проверьте настройки переменных.'
          : 'No suggestions. Check variable settings.'
      }}
    </p>
    <article
      v-for="item in items"
      :key="item.id + item.path"
      class="grid gap-1 border-t border-border py-1"
    >
      <button class="truncate text-start" @click="focusNodes(store, [item.id])">
        {{ item.name }}
      </button>
      <span>{{ item.path }} · {{ item.source }} → {{ item.target }} · {{ item.variableName }}</span>
      <button v-if="exceptions" @click="resolve(item, 'restore')">
        {{ ru ? 'Вернуть в проверку' : 'Remove exception' }}
      </button>
      <div v-else class="flex justify-between">
        <button @click="resolve(item, 'bind')">
          {{ ru ? 'Привязать переменную' : 'Bind variable' }}
        </button>
        <button @click="resolve(item, 'ignore')">{{ ru ? 'Исключить' : 'Exempt' }}</button>
      </div>
    </article>
  </details>
</template>
