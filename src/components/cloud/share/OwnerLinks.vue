<script setup lang="ts">
import * as v from 'valibot'
import { computed, ref, watch } from 'vue'

import { useLocale } from '@open-pencil/vue/i18n'

import { cloudServerFetch } from '@/app/cloud/sessions/connection'
import type { cloudShareTarget } from '@/app/cloud/sharing/document'

// Keep the sharing dialog usable when the policy service is slow.
const OWNER_RULE_TIMEOUT_MS = 8000
const ownerSchema = v.strictObject({
  mode: v.picklist(['inherit', 'password', 'disabled']),
  revision: v.nullable(v.pipe(v.string(), v.uuid()))
})
const { target } = defineProps<{ target: NonNullable<ReturnType<typeof cloudShareTarget>> }>()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const emit = defineEmits<{ changed: [] }>()
type Rule = v.InferOutput<typeof ownerSchema>
const rule = ref<Rule>()
const draft = ref<Rule['mode']>('inherit')
const busy = ref(false)
const failed = ref(false)
let seq = 0
async function request(change?: Rule) {
  const current = ++seq
  busy.value = true
  failed.value = false
  try {
    const res = await cloudServerFetch(target.server.id)(
      target.discovery.apiURL + '/v1/documents/' + target.documentId + '/owner-links',
      {
        method: change ? 'POST' : 'GET',
        headers: change ? { 'Content-Type': 'application/json' } : undefined,
        body: change ? JSON.stringify(change) : undefined,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(OWNER_RULE_TIMEOUT_MS)
      }
    )
    if (!res.ok) throw new Error('Policy unavailable')
    const next = v.parse(ownerSchema, await res.json())
    if (current !== seq) return
    rule.value = next
    draft.value = next.mode
    if (change) emit('changed')
  } catch {
    if (current === seq && change) failed.value = true
  } finally {
    if (current === seq) busy.value = false
  }
}
watch(
  () => target,
  () => {
    rule.value = undefined
    void request()
  },
  { immediate: true }
)
</script>
<template>
  <details v-if="rule" class="my-2 text-xs">
    <summary>{{ ru ? 'Ссылки во всех моих командах' : 'Links across all my workspaces' }}</summary>
    <div class="my-2 grid gap-2">
      <p>
        {{
          ru
            ? 'Настройка действует на ссылки документов и гостевые показы во всех командах, которыми вы владеете. После снятия запрета прежние ссылки могут заработать снова.'
            : 'This affects document links and guest presentations in every workspace you own. Lifting a restriction can reactivate existing links.'
        }}
      </p>
      <select
        v-model="draft"
        :disabled="busy"
        :aria-label="ru ? 'Ограничение ссылок' : 'Link restriction'"
      >
        <option value="inherit">{{ ru ? 'Правила сервера' : 'Server rules' }}</option>
        <option value="password">{{ ru ? 'Обязательный пароль' : 'Require passwords' }}</option>
        <option value="disabled">{{ ru ? 'Отключить ссылки' : 'Disable links' }}</option>
      </select>
      <button
        type="button"
        :disabled="busy || draft === rule.mode"
        @click="request({ mode: draft, revision: rule.revision })"
      >
        {{ ru ? 'Применить ко всем моим командам' : 'Apply to all my workspaces' }}
      </button>
      <p v-if="failed" role="alert">
        {{
          ru
            ? 'Не удалось сохранить. Откройте окно заново для проверки настроек.'
            : 'Save failed. Reopen sharing to check the current rule.'
        }}
      </p>
    </div>
  </details>
</template>
