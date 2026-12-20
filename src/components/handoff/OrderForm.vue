<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'

import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { assetSummary, type DesignAssets, type tableFields } from '@/app/editor/handoff/form-assets'
import { appointmentExample, parseOrder, insertOrder } from '@/app/editor/handoff/order-form'
import { focusNodes } from '@/app/editor/selection/focus'

import FormMaterials from './FormMaterials.vue'
import GeneratePlan from './GeneratePlan.vue'
import SavedTemplates from './SavedTemplates.vue'
const { ru: inputRu } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const title = ref(inputRu ? 'Заказ' : 'Order'),
  fields = ref(inputRu ? 'Товар\nКоличество' : 'Item\nQuantity'),
  button = ref(inputRu ? 'Заказать' : 'Order now')
const reviewing = ref(false)
function resetReview() {
  reviewing.value = false
  submitted.value = false
}
function tryOrder() {
  if (plan.value?.confirmation && !reviewing.value) {
    reviewing.value = true
    return
  }
  submitted.value = true
}
const submitted = ref(false),
  error = ref(false)
const componentButtons = ref(false)
const confirm = ref(false)
const dateField = ref('')
const assets = shallowRef<DesignAssets>({})
const schema = ref<ReturnType<typeof tableFields> | null>(null)
const draftId = ref(0)
function freshInstruction() {
  draftId.value++
  assets.value = {}
  schema.value = null
  resetReview()
}
const material = computed(() => assetSummary(assets.value, schema.value ?? undefined))
watch(schema, (value) => {
  if (!value) return
  fields.value = value.fields.join('\n')
  dateField.value = value.dateField ?? ''
  resetReview()
})
watch([dateField, fields], () => {
  if (
    schema.value &&
    (schema.value.fields.join('\n') !== fields.value ||
      (schema.value.dateField ?? '') !== dateField.value)
  )
    schema.value = null
})
function validateGenerated(json: string) {
  const result = parseOrder(JSON.parse(json))
  return JSON.stringify(schema.value ? parseOrder({ ...result, ...schema.value }) : result)
}
const reviewTitle = ref(inputRu ? 'Проверьте заказ' : 'Review order')
const submitLabel = ref(inputRu ? 'Подтвердить' : 'Confirm')
const receipt = ref(inputRu ? 'Заказ принят' : 'Order accepted')
const plan = computed(() => {
  try {
    return parseOrder({
      title: title.value,
      fields: fields.value.split('\n'),
      button: button.value,
      dateField: dateField.value || undefined,
      confirmation: confirm.value
        ? { title: reviewTitle.value, button: submitLabel.value, receipt: receipt.value }
        : undefined
    })
  } catch {
    return null
  }
})
async function load(e: Event) {
  const input = e.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (file.size > 4096) throw new Error('Unable to complete Order Form operation')
    replacePlan(await file.text())
  } catch {
    error.value = true
  }
}
function save() {
  if (plan.value)
    downloadBlob(
      new TextEncoder().encode(JSON.stringify(plan.value)),
      'form.json',
      'application/json'
    )
}
function insert(interactive = false) {
  if (plan.value && resolveEditorProfile(store.state).edits)
    focusNodes(store, [
      insertOrder(
        store,
        plan.value,
        interactive
          ? {
              review: inputRu ? 'Проверьте заказ' : 'Review order',
              back: inputRu ? 'Изменить' : 'Edit'
            }
          : undefined,
        assets.value,
        componentButtons.value
      )
    ])
}
function replacePlan(json: string) {
  const p = parseOrder(JSON.parse(json))
  dateField.value = p.dateField ?? ''
  confirm.value = !!p.confirmation
  if (p.confirmation) {
    reviewTitle.value = p.confirmation.title
    submitLabel.value = p.confirmation.button
    receipt.value = p.confirmation.receipt
  }
  title.value = p.title
  fields.value = p.fields.join('\n')
  button.value = p.button
  resetReview()
  error.value = false
}
</script>
<template>
  <details data-test-id="order-form" @input="resetReview">
    <summary>{{ ru ? 'Конструктор формы' : 'Form builder' }}</summary>
    <SavedTemplates
      kind="form"
      :ru="ru"
      :content="plan ? JSON.stringify(plan) : ''"
      @load="replacePlan"
    />
    <FormMaterials :key="draftId" v-model="assets" v-model:schema="schema" :ru="ru" />
    <pre v-if="material" class="max-h-24 overflow-auto whitespace-pre-wrap break-all">{{
      material
    }}</pre>
    <GeneratePlan
      :material="material"
      @fresh="freshInstruction"
      kind="form"
      :ru="ru"
      :example="
        dateField
          ? appointmentExample
          : '{&quot;title&quot;:&quot;Order&quot;,&quot;fields&quot;:[&quot;Item&quot;],&quot;button&quot;:&quot;Buy&quot;}'
      "
      :validate="validateGenerated"
      @apply="replacePlan($event)"
    />
    <div class="grid gap-2">
      <label
        >{{ ru ? 'Заголовок' : 'Title'
        }}<input v-model="title" maxlength="60" class="w-full bg-transparent"
      /></label>
      <label
        >{{ ru ? 'Поля по одному в строке' : 'Fields, one per line'
        }}<textarea v-model="fields" class="w-full bg-transparent" />
      </label>
      <label
        >{{ ru ? 'Поле календаря' : 'Calendar field' }}
        <select v-model="dateField" class="w-full">
          <option value="">{{ ru ? 'Без календаря' : 'No calendar' }}</option>
          <option
            v-for="item in [
              ...new Set(
                fields
                  .split('\n')
                  .map((f) => f.trim())
                  .filter(Boolean)
              )
            ]"
            :value="item"
            :key="item"
          >
            {{ item }}
          </option>
        </select></label
      >
      <label
        >{{ ru ? 'Кнопка' : 'Button'
        }}<input v-model="button" maxlength="60" class="w-full bg-transparent"
      /></label>
      <label
        >{{ ru ? 'Открыть план' : 'Open plan'
        }}<input type="file" accept=".json" class="w-full" @change="load"
      /></label>
      <label
        ><input type="checkbox" v-model="confirm" />{{
          ru ? 'Проверка и подтверждение перед отправкой' : 'Review and confirm before submitting'
        }}</label
      >
      <template v-if="confirm">
        <label
          >{{ ru ? 'Заголовок проверки' : 'Review heading'
          }}<input v-model="reviewTitle" maxlength="60"
        /></label>
        <label
          >{{ ru ? 'Кнопка подтверждения' : 'Confirmation button'
          }}<input v-model="submitLabel" maxlength="60"
        /></label>
        <label
          >{{ ru ? 'Сообщение после отправки' : 'Receipt message'
          }}<input v-model="receipt" maxlength="60"
        /></label>
      </template>
      <p v-if="error || !plan" role="alert">
        {{ ru ? 'Проверьте шаблон и имена полей (1–8)' : 'Check template and field names (1–8)' }}
      </p>
      <template v-if="plan">
        <form
          :key="JSON.stringify([draftId, plan])"
          class="grid gap-2 rounded border p-2"
          @submit.prevent="tryOrder"
        >
          <strong>{{ reviewing ? plan.confirmation?.title : plan.title }}</strong>
          <label v-for="field in plan.fields" :key="field"
            >{{ field
            }}<input
              required
              :type="field === plan.dateField ? 'date' : 'text'"
              :max="field === plan.dateField ? '9999-12-31' : undefined"
              :readonly="reviewing"
              maxlength="200"
              class="w-full bg-transparent border"
          /></label>
          <button v-if="reviewing" type="button" @click="resetReview">
            {{ ru ? 'Исправить' : 'Edit answers' }}
          </button>
          <button v-if="!submitted || !reviewing" type="submit">
            {{ reviewing ? plan.confirmation?.button : plan.button }}
          </button>
          <output v-if="submitted && reviewing">{{ plan.confirmation?.receipt }}</output>
          <small>{{
            submitted
              ? ru
                ? 'Проверено локально'
                : 'Validated locally'
              : ru
                ? 'Данные не отправляются'
                : 'Local preview only'
          }}</small>
        </form>
        <button @click="save">{{ ru ? 'Сохранить план' : 'Save plan' }}</button>
        <label
          ><input v-model="componentButtons" type="checkbox" />{{
            ru ? 'Создать кнопки как компоненты' : 'Create buttons as components'
          }}</label
        >
        <button data-test-id="insert-checkout" @click="insert(true)">
          {{ ru ? 'Вставить прототип с проверкой заказа' : 'Insert checkout and review screens' }}
        </button>
        <small>{{
          ru
            ? 'Поля связаны в редакторе и HTML. Данные не отправляются.'
            : 'Fields stay linked in preview and HTML. No orders are sent.'
        }}</small>
        <button @click="insert()">{{ ru ? 'Вставить слоями' : 'Insert as layers' }}</button>
      </template>
    </div>
  </details>
</template>
