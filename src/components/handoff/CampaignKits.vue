<script setup lang="ts">
import { fromUint8Array } from 'js-base64'
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'

import { useEditorStore } from '@/app/editor/active-store'
import { insertKit, readKit, campaignKits } from '@/app/editor/handoff/campaign-presets'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'
import AppNumberInput from '@/components/ui/input/AppNumberInput.vue'

import TeamTemplates from './TeamTemplates.vue'

const { ru, id } = defineProps<{ ru: boolean; id: string }>()
const store = useEditorStore()
const kit = ref(readKit(JSON.stringify(campaignKits[0])))
const failed = ref(false),
  busy = ref(false)
const photo = ref<HTMLInputElement>()
async function includeArtwork() {
  const source = photo.value?.files?.[0]
  const target = kit.value
  if (!source || source.size > 45000) {
    failed.value = true
    return
  }
  try {
    const artwork = fromUint8Array(new Uint8Array(await source.arrayBuffer()))
    if (target !== kit.value || source !== photo.value?.files?.[0]) return
    kit.value = readKit(JSON.stringify({ ...target, artwork }))
    photo.value.value = ''
    failed.value = false
  } catch {
    failed.value = true
  }
}
const valid = computed(() => {
  try {
    return JSON.stringify(readKit(JSON.stringify(kit.value)))
  } catch {
    return ''
  }
})
function load(source: string) {
  try {
    kit.value = readKit(source)
    if (photo.value) photo.value.value = ''
    failed.value = false
  } catch {
    failed.value = true
  }
}
watch(
  () => id,
  () => {
    if (photo.value) photo.value.value = ''
  }
)
async function create() {
  const graph = store.graph,
    selection = id,
    revision = store.state.sceneVersion
  const payload = valid.value
  const file = photo.value?.files?.[0]
  busy.value = true
  failed.value = false
  try {
    if (file && file.size > 4194304) throw new Error('Image too large')
    const data = file ? new Uint8Array(await file.arrayBuffer()) : undefined
    if (
      graph !== store.graph ||
      selection !== id ||
      revision !== store.state.sceneVersion ||
      !handoffProfile(store.state).annotate ||
      !store.leaveCanvasView()
    )
      throw new Error('Selection changed')
    try {
      focusNodesOnTheirPage(store, insertKit(store, payload, data))
    } catch (error) {
      store.startInspect()
      throw error
    }
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details data-test-id="campaign-kits">
    <summary>{{ ru ? 'Макеты бренда' : 'Brand layouts' }}</summary>
    <fieldset class="grid min-w-0 gap-1" :disabled="busy">
      <div class="flex gap-2">
        <button
          v-for="item in campaignKits"
          :key="item.style"
          class="rounded border border-border p-1"
          @click="load(JSON.stringify(item))"
        >
          {{ item.style }}
        </button>
      </div>
      <label
        >{{ ru ? 'Бренд' : 'Brand name'
        }}<input v-model="kit.brand" maxlength="19" class="w-full border"
      /></label>
      <label
        >{{ ru ? 'Заголовок кампании' : 'Campaign title'
        }}<input v-model="kit.title" maxlength="28" class="w-full border"
      /></label>
      <label
        >{{ ru ? 'Призыв к действию' : 'Call to action'
        }}<input v-model="kit.action" maxlength="19" class="w-full border"
      /></label>

      <label
        ><input
          type="checkbox"
          :checked="!!kit.format"
          @change="kit.format = kit.format ? undefined : { width: 1080, height: 1080, margin: 48 }"
        />{{ ru ? 'Свой размер' : 'Custom size' }}</label
      >
      <template v-if="kit.format">
        <label
          >{{ ru ? 'Ширина' : 'Width'
          }}<AppNumberInput min="240" max="4096" v-model="kit.format.width"
        /></label>
        <label
          >{{ ru ? 'Высота' : 'Height'
          }}<AppNumberInput min="180" max="4096" v-model="kit.format.height"
        /></label>
        <label
          >{{ ru ? 'Поля до 15%' : 'Inset up to 15%'
          }}<AppNumberInput min="0" max="200" v-model="kit.format.margin"
        /></label>
      </template>
      <label
        >{{ ru ? 'Шрифт' : 'Font'
        }}<select v-model="kit.font">
          <option :value="undefined">{{ ru ? 'По умолчанию' : 'Default' }}</option>
          <option>Inter</option>
          <option>Roboto</option>
          <option>Arial</option>
        </select></label
      >
      <label
        ><input type="checkbox" v-model="kit.lockTitle" />{{
          ru ? 'Защитить заголовок' : 'Lock title'
        }}</label
      >
      <label
        ><input type="checkbox" v-model="kit.lockAction" />{{
          ru ? 'Защитить призыв' : 'Lock action'
        }}</label
      >
      <label
        ><input type="checkbox" v-model="kit.lockPhoto" />{{
          ru ? 'Защитить фото' : 'Lock photo'
        }}</label
      >
      <button v-if="!kit.artwork" @click="includeArtwork">
        {{
          ru
            ? 'Разрешаю добавить выбранное фото в шаблон команды (до 45 КБ)'
            : 'Include approved photo in team template (45 KB max)'
        }}
      </button>
      <button v-else @click="kit.artwork = undefined">
        {{ ru ? 'Убрать фото из шаблона' : 'Remove template photo' }}
      </button>
      <TeamTemplates :ru="ru" :content="valid" kind="campaignLayout" @load="load" />
      <label
        >{{ ru ? 'Фото вместо орнамента' : 'Photo instead of artwork'
        }}<input ref="photo" type="file" accept="image/png,image/jpeg" class="w-full"
      /></label>
      <button :disabled="!valid" @click="create">
        {{
          kit.format
            ? ru
              ? 'Создать макет'
              : 'Create layout'
            : ru
              ? 'Создать 768 и 1440'
              : 'Create 768 and 1440'
        }}
      </button>
      <small v-if="failed || !valid" role="alert">{{
        ru
          ? 'Проверьте поля, права и фото до 4 МиБ.'
          : 'Check fields, access and photo up to 4 MiB.'
      }}</small>
    </fieldset>
  </details>
</template>
