<script setup lang="ts">
import { useOnline, usePreferredReducedMotion } from '@vueuse/core'
import { computed, ref, watch, onBeforeUnmount } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { slideRows } from '@open-pencil/scene-graph/slides'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { supportsMeetingTools } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { audience, changeNotes, mergeNotes, offlineDeck } from '@/app/editor/handoff/deck'
import { field } from '@/app/editor/handoff/measure'
import { flowsFor, screens } from '@/app/editor/handoff/prototype'
import { handoff } from '@/app/editor/handoff/rollout'
import { png } from '@/app/editor/handoff/versions'
import { playerURL } from '@/app/editor/handoff/youtube'
import SessionPoll from '@/components/collab-panel/SessionPoll.vue'

import ImportSlides from './ImportSlides.vue'
import PrototypePlayer from './PrototypePlayer.vue'
import SlideMaster from './SlideMaster.vue'
import SlideVideo from './SlideVideo.vue'
const { ru } = defineProps<{ ru: boolean }>()
const store = useEditorStore()
const page = computed(() => store.state.currentPageId)
const list = useSceneComputed(() =>
  slideRows(store.graph, page.value)
    .flat()
    .map((n) => ({ id: n.id, name: n.name }))
)
const ids = useSceneComputed(() => audience(store.graph, page.value))
const edit = ref('')
const current = useSceneComputed(() => store.graph.getNode(edit.value))
const draft = ref(''),
  base = ref('')
const dirty = computed(() => base.value !== draft.value)
const conflict = useSceneComputed(
  () => current.value && base.value !== (current.value.slide?.notes ?? '')
)
const incoming = useSceneComputed(() => current.value?.slide?.notes ?? '')
const merged = computed(() => mergeNotes(base.value, draft.value, incoming.value))
function review(value: string | null) {
  const node = store.graph.getNode(edit.value)
  if (value === null || !node || !editable.value || incoming.value !== (node.slide?.notes ?? ''))
    return
  base.value = incoming.value
  draft.value = value
}
const editable = useSceneComputed(
  () => !current.value?.locked && resolveEditorProfile(store.state).edits
)
function reload() {
  base.value = current.value?.slide?.notes ?? ''
  draft.value = base.value
}
watch(
  list,
  (items) => {
    if (!items.some((s) => s.id === edit.value)) edit.value = items[0]?.id ?? ''
  },
  { immediate: true }
)
watch(edit, reload, { immediate: true })
watch(conflict, (changed) => {
  if (changed && !dirty.value) reload()
})
function save() {
  const n = store.graph.getNode(edit.value)
  if (!n || !editable.value || conflict.value) return
  const slide = changeNotes(n, base.value, draft.value)
  store.updateNodeWithUndo(n.id, { slide }, 'Edit speaker notes')
  reload()
}
const dialog = ref<HTMLDialogElement>()
const active = ref('')
const image = ref('')
const failed = ref(false)
const reduce = usePreferredReducedMotion()
const position = computed(() => ids.value.indexOf(active.value))
const duration = ref(0)
const edge = ref('')
function animateSlide(event: Event) {
  const ms = duration.value
  duration.value = 0
  if (!(event.target instanceof HTMLImageElement) || !ms || reduce.value === 'reduce') return
  const x = 100 * (Number(edge.value === 'RIGHT') - Number(edge.value === 'LEFT'))
  const y = 100 * (Number(edge.value === 'BOTTOM') - Number(edge.value === 'TOP'))
  event.target.animate(
    x || y
      ? [{ transform: 'translate(' + x + '%,' + y + '%)' }, { transform: 'none' }]
      : [{ opacity: 0 }, { opacity: 1 }],
    { duration: ms }
  )
}
const demos = useSceneComputed(() => {
  const all = flowsFor(screens(store.graph, page.value).filter((f) => !f.internalOnly))
  return all.filter((f) => all.filter((other) => other.name === f.name).length === 1)
})
const includeDemos = ref(false)
async function packagedDemos(current: () => boolean) {
  const output = new Map<string, string>()
  if (!includeDemos.value) return output
  const { presentation } = await import('@/app/editor/handoff/presentation')
  const { offlineHTML } = await import('@/app/editor/handoff/offline')
  let bytes = 0
  for (const id of ids.value) {
    const slide = store.graph.getNode(id)
    const name = slide && field(slide, 'presentation-flow')
    if (!name) continue
    const flow = demos.value.find((f) => f.name === name)
    if (!flow || !current()) throw new Error('Unknown demo')
    const data = await presentation(store, flow.id, true)
    if (data.skipped || !current()) throw new Error('Review unsupported demo interactions')
    const html = offlineHTML(data.slides)
    bytes += html.length
    if (bytes > 64 * 1024 * 1024) throw new Error('Demo size limit')
    output.set(id, html)
  }
  return output
}
const demo = ref('')
const activeDemo = useSceneComputed(() => {
  const slide = store.graph.getNode(active.value)
  const name = slide && field(slide, 'presentation-flow')
  return demos.value.find((f) => f.name === name)
})
const online = useOnline()
const consent = ref(false)
const clip = useSceneComputed(() => {
  const slide = store.graph.getNode(active.value)
  return slide ? playerURL(field(slide, 'presentation-video')) : null
})
watch(
  [active, clip, online, demo],
  () => {
    consent.value = false
  },
  { flush: 'sync' }
)
function linkVideo(id: string) {
  const slide = current.value
  if (!slide || !editable.value || (id && !playerURL(id))) return
  const pluginData = slide.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'presentation-video'
  )
  if (id) pluginData.push({ pluginId: 'mglabs-handoff', key: 'presentation-video', value: id })
  store.updateNodeWithUndo(slide.id, { pluginData }, 'Link presentation video')
}
function linkDemo(event: Event) {
  const slide = current.value
  const name = (event.target as HTMLSelectElement).value
  if (!slide || !editable.value || (name && !demos.value.some((f) => f.name === name))) return
  const pluginData = slide.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'presentation-flow'
  )
  if (name) pluginData.push({ pluginId: 'mglabs-handoff', key: 'presentation-flow', value: name })
  store.updateNodeWithUndo(slide.id, { pluginData }, 'Link slide demo')
}
function resumeSlides() {
  demo.value = ''
  dialog.value?.focus()
}
function stop() {
  demo.value = ''
  active.value = ''
  image.value = ''
  dialog.value?.close()
}
function show(index: number) {
  const id = ids.value[index]
  if (!id) return
  const animation = store.graph.getNode(active.value)?.slide?.transition
  edge.value = animation?.style.split('_FROM_')[1] ?? ''
  duration.value =
    animation && (animation.style === 'DISSOLVE' || edge.value) && reduce.value !== 'reduce'
      ? Math.min(3000, animation.duration * 1000)
      : 0
  active.value = id
  if (!dialog.value?.open) dialog.value?.showModal()
  dialog.value?.focus()
}
watch([active, () => store.state.sceneVersion], async ([id], _, cleanup) => {
  if (!id) return
  const n = store.graph.getNode(id)
  if (!n || !ids.value.includes(id)) {
    stop()
    return
  }
  let valid = true
  cleanup(() => {
    valid = false
  })
  failed.value = false
  image.value = ''
  try {
    const data = await renderSlide(id)
    if (valid) image.value = data
  } catch {
    if (valid) failed.value = true
  }
})
async function renderSlide(id: string) {
  const n = store.graph.getNode(id)
  if (!n || !ids.value.includes(id)) throw new Error('Slide unavailable')
  const bytes = await store.renderExportImage(
    [id],
    Math.min(2, 1600 / Math.max(1, n.width, n.height)),
    'PNG',
    page.value,
    { useAbsoluteBounds: true }
  )
  if (!bytes) throw new Error('Missing slide')
  return png(bytes)
}
const preparing = ref(false),
  exportError = ref(false)
const canDownload = computed(() => handoff.assets && resolveEditorProfile(store.state).edits)
let mounted = true
onBeforeUnmount(() => {
  mounted = false
})
async function prepare(format: 'html' | 'pptx' | 'speaker' | 'bundle' = 'html') {
  if (preparing.value || !canDownload.value) return
  const graph = store.graph,
    revision = store.state.sceneVersion,
    source = page.value
  const current = () =>
    mounted &&
    graph === store.graph &&
    source === page.value &&
    revision === store.state.sceneVersion &&
    canDownload.value
  preparing.value = true
  exportError.value = false
  try {
    const portable = async () =>
      offlineDeck([...ids.value], renderSlide, current, ru, await packagedDemos(current))
    if (format !== 'html') {
      const { renderNodesToPPTX } = await import('@open-pencil/core/io')
      if (!current()) return
      const data = await renderNodesToPPTX(graph, source, [...ids.value], {
        includeSpeakerNotes: format === 'speaker'
      })
      if (!data) throw new Error('Missing slides')
      if (format === 'bundle' && current()) {
        const { audienceBundle } = await import('@/app/editor/handoff/audience-bundle')
        const archive = await audienceBundle(data, await portable(), ids.value.length)
        if (current()) downloadBlob(archive, 'audience.zip', 'application/zip')
        return
      }
      if (current())
        downloadBlob(
          data,
          format === 'speaker' ? 'slides-with-notes.pptx' : 'slides.pptx',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        )
      return
    }
    const html = await portable()
    if (current()) downloadBlob(new TextEncoder().encode(html), 'slides.html', 'text/html')
  } catch {
    exportError.value = true
  } finally {
    preparing.value = false
  }
}
watch(page, stop)
onBeforeUnmount(stop)
</script>
<template>
  <section v-if="list.length" class="grid gap-1 p-2 text-xs" data-test-id="deck">
    <button :disabled="!ids.length" @click="show(0)">
      {{ ru ? 'Показать презентацию' : 'Present slides' }}
    </button>
    <SlideMaster v-if="editable" :ru="ru" />
    <label v-if="canDownload && demos.length"
      ><input type="checkbox" v-model="includeDemos" :disabled="preparing" />{{
        ru
          ? 'Включить связанные демо без медиа и таблиц'
          : 'Include linked demos without media or tables'
      }}</label
    >
    <button v-if="canDownload" :disabled="preparing || !ids.length" @click="prepare()">
      {{
        ru
          ? 'Скачать слайды без заметок для показа офлайн'
          : 'Download offline slides without notes'
      }}
    </button>
    <template v-if="canDownload">
      <button :disabled="preparing || !ids.length" @click="prepare('bundle')">
        {{ ru ? 'ZIP для зрителей · HTML и PPTX' : 'Audience ZIP · HTML and PPTX' }}
      </button>
      <button :disabled="preparing || !ids.length" @click="prepare('pptx')">
        {{ ru ? 'PPTX без заметок' : 'PPTX without notes' }}
      </button>
      <button :disabled="preparing || !ids.length || dirty" @click="prepare('speaker')">
        {{ ru ? 'PPTX с сохранёнными заметками' : 'PPTX with saved notes' }}
      </button>
      <ImportSlides :ru="ru" />
    </template>
    <small v-if="exportError" role="alert">{{
      ru
        ? 'Проверьте изменения и размер. До 200 слайдов и 64 МиБ изображений в HTML.'
        : 'Check changes and size. Up to 200 slides and 64 MiB of embedded images.'
    }}</small>
    <details v-if="current">
      <summary>{{ ru ? 'Заметки докладчика' : 'Speaker notes' }}</summary>
      <select v-model="edit" :disabled="dirty" :aria-label="ru ? 'Слайд' : 'Slide'" class="w-full">
        <option v-for="(item, i) in list" :key="item.id" :value="item.id">
          {{ i + 1 }} · {{ item.name }}
        </option>
      </select>
      <SlideVideo
        :key="current.id"
        :video="field(current, 'presentation-video')"
        :editable="editable"
        :ru="ru"
        @save="linkVideo"
      />
      <label v-if="demos.length || field(current, 'presentation-flow')"
        >{{ ru ? 'Связанный сценарий' : 'Linked flow' }}
        <select
          :disabled="!editable"
          :value="field(current, 'presentation-flow') ?? ''"
          @change="linkDemo"
        >
          <option value="">{{ ru ? 'Нет' : 'None' }}</option>
          <option v-for="flow in demos" :key="flow.id" :value="flow.name">{{ flow.name }}</option>
        </select>
      </label>
      <textarea
        v-model="draft"
        class="w-full"
        :readonly="!editable"
        maxlength="2000"
        :aria-label="ru ? 'Общие заметки' : 'Shared notes'"
      />
      <small>{{
        ru
          ? 'Заметки доступны в документе. На экране показа их нет.'
          : 'Notes are shared in the document and hidden during the show.'
      }}</small>
      <p v-if="conflict" role="alert">
        {{ ru ? 'Заметки изменены другим автором' : 'Notes changed by another author' }}
      </p>
      <div v-if="conflict" class="grid gap-2">
        <label
          >{{ ru ? 'Последняя сохранённая версия' : 'Latest saved version' }}
          <textarea :value="incoming" readonly class="w-full" data-test-id="saved-notes" />
        </label>
        <template v-if="editable">
          <button v-if="merged !== null" @click="review(merged)">
            {{ ru ? 'Объединить в черновике' : 'Merge into draft' }}
          </button>
          <template v-else>
            <small>{{
              ru
                ? 'Изменения пересекаются или не помещаются. Сверьте версии и отредактируйте черновик.'
                : 'Changes overlap or exceed the limit. Compare both versions and edit your draft.'
            }}</small>
            <button
              v-if="incoming && draft && incoming.length + draft.length + 1 <= 2000"
              @click="review([incoming, draft].join('\n'))"
            >
              {{ ru ? 'Оставить оба текста в черновике' : 'Keep both in draft' }}
            </button>
            <button @click="review(draft)">
              {{ ru ? 'Продолжить с моим черновиком' : 'Keep my draft' }}
            </button>
          </template>
          <small>{{ ru ? 'Сохраните после проверки.' : 'Review the draft before saving.' }}</small>
        </template>
      </div>
      <button :disabled="!editable || !dirty || conflict || draft.length > 2000" @click="save">
        {{ ru ? 'Сохранить заметки' : 'Save notes' }}
      </button>
      <button v-if="dirty || conflict" @click="reload">
        {{ ru ? 'Загрузить сохранённые' : 'Reload saved notes' }}
      </button>
    </details>
    <Teleport to="body">
      <dialog
        ref="dialog"
        class="m-auto h-screen max-h-none w-screen max-w-none bg-black text-white"
        tabindex="-1"
        data-test-id="audience"
        @close="stop"
        @keydown.stop
        @keydown.left.prevent="show(position - 1)"
        @keydown.right.prevent="show(position + 1)"
      >
        <div v-if="active" class="flex h-full flex-col overflow-hidden">
          <nav class="flex flex-wrap items-center justify-center gap-4 p-2">
            <button :disabled="position < 1" @click="show(position - 1)">
              {{ ru ? 'Назад' : 'Previous' }}
            </button>
            <span>{{ position + 1 }} / {{ ids.length }}</span>
            <button :disabled="position + 1 >= ids.length" @click="show(position + 1)">
              {{ ru ? 'Далее' : 'Next' }}
            </button>
            <button v-if="activeDemo" @click="demo = activeDemo.id">
              {{ ru ? 'Открыть демо' : 'Run demo' }}
            </button>
            <button v-if="clip && online" @click="consent = !consent">
              {{
                consent
                  ? ru
                    ? 'Закрыть видео'
                    : 'Close video'
                  : ru
                    ? 'Загрузить видео с YouTube'
                    : 'Load video from YouTube'
              }}
            </button>
            <span v-else-if="clip">{{
              ru ? 'Видео недоступно без сети' : 'Video unavailable offline'
            }}</span>
            <SessionPoll v-if="supportsMeetingTools(store.getStorageBinding())" />
            <button @click="stop">{{ ru ? 'Завершить' : 'End show' }}</button>
          </nav>
          <iframe
            v-if="consent && clip && online && !demo"
            class="min-h-0 w-full flex-1"
            aria-label="YouTube"
            :src="clip"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerpolicy="strict-origin"
            allow="encrypted-media; fullscreen"
          />
          <p v-else-if="failed" role="alert">
            {{ ru ? 'Не удалось отобразить слайд' : 'Cannot display slide' }}
          </p>
          <img
            v-else-if="image"
            :src="image"
            alt=""
            class="min-h-0 flex-1 object-contain"
            @load="animateSlide"
          />
        </div>
      </dialog>
    </Teleport>
    <PrototypePlayer v-if="demo" :start="demo" @close="resumeSlides" />
  </section>
</template>
