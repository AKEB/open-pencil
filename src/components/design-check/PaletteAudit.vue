<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { auditPalette, resolveFinding } from '@/app/editor/design-check/colour-variables'
import { focusNodes } from '@/app/editor/selection/focus'

const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const store = useEditorStore()
const exceptions = ref(false)
const items = ref<ReturnType<typeof auditPalette>>()
const stale = ref(false)
watch([() => store.graph, () => store.state.currentPageId], () => {
  items.value = undefined
  stale.value = false
})
function scan(ignored = false) {
  exceptions.value = ignored
  stale.value = false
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
    <summary>{{ ru ? 'Цвета вне палитры' : 'Off-palette colours' }}</summary>
    <p>
      {{
        ru
          ? 'Одиночные непрозрачные заливки текущей страницы. До 100 предложений по переменным цвета.'
          : 'Single opaque fills on this page. Up to 100 suggestions from colour variables.'
      }}
    </p>
    <div class="flex justify-between">
      <button @click="scan()">{{ ru ? 'Проверить страницу' : 'Check page' }}</button>
      <button @click="scan(true)">{{ ru ? 'Исключения' : 'Exceptions' }}</button>
    </div>
    <span v-if="stale" role="alert">{{
      ru ? 'Слой изменён. Список обновлён.' : 'Layer changed. List refreshed.'
    }}</span>
    <p v-if="items && !items.length">
      {{
        ru
          ? 'Нет совпадений. Проверьте переменные цвета.'
          : 'No matches. Check your colour variables.'
      }}
    </p>
    <article v-for="item in items" :key="item.id" class="grid gap-1 border-t border-border py-1">
      <button class="truncate text-start" @click="focusNodes(store, [item.id])">
        {{ item.name }}
      </button>
      <span>{{ item.source }} → {{ item.target }} · {{ item.variableName }}</span>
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
