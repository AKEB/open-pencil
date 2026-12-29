<script setup lang="ts">
import { ref, watch } from 'vue'

import { usageStorage } from '@/app/cache'
import {
  readTemplates,
  saveTemplate,
  removeTemplate,
  type TemplateKind
} from '@/app/editor/handoff/templates'

import TeamTemplates from './TeamTemplates.vue'
const { kind, content, ru } = defineProps<{ kind: TemplateKind; content: string; ru: boolean }>()
const emit = defineEmits<{ load: [value: string] }>()
const name = ref(''),
  error = ref(false)
const items = ref<ReturnType<typeof readTemplates>>([])
const storageKey = () => 'mglabs.templates.v1.' + kind
function refresh() {
  try {
    items.value = readTemplates(kind, usageStorage.getItem(storageKey()))
    error.value = false
  } catch {
    error.value = true
    items.value = []
  }
}
watch(
  () => kind,
  () => {
    name.value = ''
    refresh()
  },
  { immediate: true }
)
function change(remove?: (typeof items.value)[number]) {
  try {
    const key = storageKey()
    const current = usageStorage.getItem(key)
    if (
      remove &&
      !readTemplates(kind, current).some(
        (t) => t.name === remove.name && t.content === remove.content
      )
    )
      throw new Error('Template changed')
    usageStorage.setItem(
      key,
      remove
        ? removeTemplate(kind, current, remove.name)
        : saveTemplate(kind, current, name.value, content)
    )
    name.value = ''
    refresh()
  } catch {
    error.value = true
  }
}
</script>
<template>
  <TeamTemplates
    v-if="kind !== 'form'"
    :kind="kind"
    :ru="ru"
    :content="content"
    @load="emit('load', $event)"
  />
  <details data-test-id="saved-templates" @toggle="refresh">
    <summary>{{ ru ? 'Мои шаблоны на этом устройстве' : 'Templates on this device' }}</summary>
    <small>{{
      ru
        ? 'Доступны всем пользователям этого профиля браузера. Не сохраняйте секреты.'
        : 'Shared by this browser profile. Do not save secrets.'
    }}</small>
    <label
      >{{ ru ? 'Имя шаблона' : 'Template name'
      }}<input
        v-model="name"
        maxlength="60"
        :aria-label="ru ? 'Имя шаблона' : 'Template name'"
        class="w-full bg-transparent"
    /></label>
    <button type="button" :disabled="!name.trim() || !content.trim()" @click="change()">
      {{ ru ? 'Сохранить копию' : 'Save copy' }}
    </button>
    <p role="alert" v-if="error">
      {{
        ru
          ? 'Проверьте имя, содержимое и доступность хранилища.'
          : 'Check name, content and local storage.'
      }}
    </p>
    <div v-for="item in items" :key="item.name" class="flex flex-wrap justify-between gap-1">
      <button type="button" class="break-all" @click="emit('load', item.content)">
        {{ item.name }}
      </button>
      <button
        type="button"
        :aria-label="(ru ? 'Удалить ' : 'Delete ') + item.name"
        @click="change(item)"
      >
        ×
      </button>
    </div>
  </details>
</template>
