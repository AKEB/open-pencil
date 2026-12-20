<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'

import { useEditorStore } from '@/app/editor/active-store'
import { insertKit, readKit, campaignKits } from '@/app/editor/handoff/campaign-presets'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'

import TeamTemplates from './TeamTemplates.vue'

const { ru, id } = defineProps<{ ru: boolean; id: string }>()
const store = useEditorStore()
const kit = ref(readKit(JSON.stringify(campaignKits[0])))
const failed = ref(false),
  busy = ref(false)
const photo = ref<HTMLInputElement>()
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
      <small>{{
        ru
          ? 'В каталоге сохраняются стиль и подписи. Фото добавляется только в создаваемые копии.'
          : 'The catalogue saves the style and labels. Photos go only into the new copies.'
      }}</small>
      <TeamTemplates :ru="ru" :content="valid" kind="campaignLayout" @load="load" />
      <label
        >{{ ru ? 'Фото вместо орнамента' : 'Photo instead of artwork'
        }}<input ref="photo" type="file" accept="image/png,image/jpeg" class="w-full"
      /></label>
      <button :disabled="!valid" @click="create">
        {{ ru ? 'Создать 768 и 1440' : 'Create 768 and 1440' }}
      </button>
      <small v-if="failed || !valid" role="alert">{{
        ru
          ? 'Проверьте поля, права и фото до 4 МиБ.'
          : 'Check fields, access and photo up to 4 MiB.'
      }}</small>
    </fieldset>
  </details>
</template>
