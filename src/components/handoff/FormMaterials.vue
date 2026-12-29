<script setup lang="ts">
import { ref, watch, onScopeDispose } from 'vue'

import { useEditorStore } from '@/app/editor/active-store'
import { readKit, selectBrand, replaceKit, type DesignKit } from '@/app/editor/handoff/design-kit'
import { tableFields, inspectAssets, type DesignAssets } from '@/app/editor/handoff/form-assets'

import PrototypeFile from './PrototypeFile.vue'
import TeamTemplates from './TeamTemplates.vue'

defineProps<{ ru: boolean }>()
const store = useEditorStore()
const assets = defineModel<DesignAssets>({ required: true })
const schema = defineModel<ReturnType<typeof tableFields> | null>('schema', { required: true })
const error = ref(false)
const emit = defineEmits<{ pending: [value: boolean] }>()
const kit = ref<DesignKit>()
const pending = ref<DesignKit>()
watch(pending, (value) => emit('pending', !!value), { flush: 'sync' })
const brand = ref('')
function clearKit() {
  kit.value = undefined
  pending.value = undefined
  brand.value = ''
}
function choose(value: string) {
  if (!kit.value) return
  brand.value = value
  assets.value = {
    ...assets.value,
    ...selectBrand(kit.value, value),
    library: { name: kit.value.name, version: kit.value.version, brand: value }
  }
}
function install(next: DesignKit) {
  try {
    kit.value = replaceKit(kit.value, next, Boolean(pending.value))
    choose(next.brands.find((b) => b.name === brand.value)?.name ?? next.brands[0].name)
    error.value = false
  } catch {
    error.value = true
  }
  pending.value = undefined
}
let current = 0
function reset() {
  current++
  error.value = false
  clearKit()
  assets.value = {}
  schema.value = null
}
watch(() => store.getStorageBinding(), reset, { flush: 'sync' })
onScopeDispose(() => {
  current++
})
function theme(value: string) {
  const next = { banner: assets.value.banner, theme: value }
  try {
    inspectAssets(next)
    current++
    clearKit()
    assets.value = next
    error.value = false
  } catch {
    error.value = true
  }
}
async function load(event: Event, kind: 'banner' | 'fields' | 'kit') {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const token = ++current
  error.value = false
  try {
    if (kind === 'kit') {
      pending.value = undefined
      if (file.size > 65536) throw new Error('Large kit')
      const next = readKit(await file.text())
      if (token !== current) return
      if (kit.value) {
        replaceKit(kit.value, next, true)
        pending.value = next
      } else install(next)
    } else if (kind === 'fields') {
      if (file.size > 4096 || !file.name.toLowerCase().endsWith('.tsv'))
        throw new Error('Invalid fields')
      const next = tableFields(await file.text())
      if (token === current) schema.value = next
    } else {
      if (file.size > 4194304) throw new Error('Invalid banner')
      const banner = new Uint8Array(await file.arrayBuffer())
      if (token !== current) return
      const next = { ...assets.value, banner }
      inspectAssets(next)
      const picture = await createImageBitmap(file)
      picture.close()
      if (token !== current) return
      assets.value = { ...assets.value, banner }
    }
  } catch {
    if (token === current) error.value = true
  }
}
</script>
<template>
  <details data-test-id="form-materials">
    <summary>{{ ru ? 'Вложения и стили команды' : 'Attachments and team styles' }}</summary>
    <div class="grid gap-1">
      <label
        >{{ ru ? 'Таблица полей TSV' : 'Field table TSV'
        }}<PrototypeFile :ru="ru"
          ><input
            class="w-full"
            type="file"
            accept=".tsv"
            @change="load($event, 'fields')" /></PrototypeFile
      ></label>
      <small>{{
        ru
          ? 'Колонки field и type, до 8 строк. Типы text и date.'
          : 'Use field and type columns with up to 8 text or date rows.'
      }}</small>
      <label
        >{{ ru ? 'Баннер формы' : 'Form banner'
        }}<PrototypeFile :ru="ru"
          ><input
            class="w-full"
            type="file"
            accept="image/png,image/jpeg"
            @change="load($event, 'banner')" /></PrototypeFile
      ></label>
      <small>{{
        ru
          ? 'PNG или JPEG до 4 МиБ. Модель получит только размеры. Вложения не входят в JSON формы.'
          : 'PNG or JPEG up to 4 MiB. Only dimensions go to the model. Attachments are excluded from form JSON.'
      }}</small>
      <label
        >{{ ru ? 'Пакет компонентов JSON' : 'Component kit JSON'
        }}<PrototypeFile :ru="ru"
          ><input
            type="file"
            accept=".json"
            class="w-full"
            @change="load($event, 'kit')" /></PrototypeFile
      ></label>
      <template v-if="kit">
        <strong>{{ kit.name }} v{{ kit.version }}</strong>
        <label
          >{{ ru ? 'Бренд' : 'Brand'
          }}<select
            class="w-full"
            :value="brand"
            @change="choose(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="item in kit.brands" :key="item.name">{{ item.name }}</option>
          </select></label
        >
        <small
          >{{ ru ? 'Кнопка' : 'Button' }} {{ kit.components.button.height }}
          {{ ru ? 'пикс.' : 'px' }} · {{ ru ? 'Поле' : 'Input' }} {{ kit.components.input.height }}
          {{ ru ? 'пикс.' : 'px' }}</small
        >
      </template>
      <template v-if="pending">
        <button type="button" @click="install(pending)">
          {{ ru ? 'Заменить на' : 'Replace with' }} {{ pending.name }} v{{ pending.version }}
        </button>
        <button type="button" @click="pending = undefined">
          {{ ru ? 'Оставить текущий' : 'Keep current' }}
        </button>
      </template>
      <TeamTemplates kind="brandLayout" :ru="ru" content="" @load="theme" />
      <small v-if="error" role="alert">{{
        ru
          ? 'Ошибка загрузки. Предыдущий выбор сохранён.'
          : 'Import failed. Previous selection kept.'
      }}</small>
      <button type="button" @click="reset">
        {{ ru ? 'Убрать вложения и тему' : 'Remove attachments and theme' }}
      </button>
    </div>
  </details>
</template>
