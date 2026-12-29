<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { bindTransitions } from '@/app/editor/handoff/click-timing'
import { mediaClock, recordMotion, soundtrack } from '@/app/editor/handoff/record-motion'
import { handoff } from '@/app/editor/handoff/rollout'
import { mixTracks, readSoundtrack, writeSoundtrack } from '@/app/editor/handoff/soundtrack'
import {
  parseTrack,
  timeline,
  saveTimeline,
  seek,
  motionSVG,
  type MotionKey
} from '@/app/editor/handoff/timeline'
import { applyTiming, linkedTiming, readTiming, timingPayload } from '@/app/editor/handoff/timing'
import { png } from '@/app/editor/handoff/versions'

import GeneratePlan from './GeneratePlan.vue'
import LayerTracks from './LayerTracks.vue'
import PrototypeFile from './PrototypeFile.vue'
import TeamTemplates from './TeamTemplates.vue'
const { id: inputId, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const saved = useSceneComputed(() => {
  const n = store.graph.getNode(inputId)
  return n && timeline(n)
})
function chooseCurve(item: MotionKey, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'custom') item.easing = [0.25, 0.1, 0.25, 1]
  else item.easing = value === 'smooth' ? 'smooth' : 'linear'
}
function copyKey(key: MotionKey): MotionKey {
  return Array.isArray(key.easing) ? { ...key, easing: [...key.easing] } : { ...key }
}
const keys = ref<MotionKey[]>([])
const position = ref(0),
  url = ref(''),
  error = ref(false),
  busy = ref(false)

const reduced = usePreferredReducedMotion()
const duration = computed(() => keys.value.at(-1)?.ms ?? 0)
const valid = computed(() => {
  const n = store.graph.getNode(inputId)
  if (!n) return false
  try {
    saveTimeline(n, keys.value)
    return true
  } catch {
    return false
  }
})
const frame = computed(() =>
  valid.value ? seek(keys.value, position.value) : { x: 0, y: 0, opacity: 1 }
)
let preview: AudioContext | undefined
let playback = 0
let transfer: AbortController | undefined
function stop() {
  cancelAnimationFrame(playback)
  if (preview) void preview.close()
  preview = undefined
  transfer?.abort()
}
onBeforeUnmount(stop)
watch(
  saved,
  (value) => {
    stop()
    position.value = 0
    keys.value = value?.map(copyKey) ?? [
      { ms: 0, x: -25, y: 0, opacity: 0 },
      { ms: 500, x: 0, y: 0, opacity: 1 }
    ]
  },
  { immediate: true }
)
watch(
  () => store.state.sceneVersion,
  () => {
    stop()
    url.value = ''
  }
)
function apply(clear = false) {
  const n = store.graph.getNode(inputId)
  if (!n || n.locked || !resolveEditorProfile(store.state).edits) return
  store.updateNodeWithUndo(
    n.id,
    { pluginData: saveTimeline(n, clear ? null : keys.value) },
    'Update animation'
  )
}
const ruleName = ref('')
const affected = ref(0)
watch(
  [() => inputId, saved],
  () => {
    const node = store.graph.getNode(inputId)
    ruleName.value = node ? (linkedTiming(node)?.name ?? '') : ''
    affected.value = 0
  },
  { immediate: true }
)
const timing = computed(() => {
  try {
    return valid.value ? timingPayload(ruleName.value, keys.value) : ''
  } catch {
    return ''
  }
})
function previewRule(content: string) {
  try {
    const rule = readTiming(content)
    if (rule.frames.length !== keys.value.length) throw new Error('Key count')
    keys.value = keys.value.map(({ x, y, opacity }, i) => ({ x, y, opacity, ...rule.frames[i] }))
    ruleName.value = rule.name
    error.value = false
  } catch {
    error.value = true
  }
}
function bindRule(all: boolean, transition = false) {
  try {
    const rule = readTiming(timing.value)
    affected.value = transition
      ? bindTransitions(store, inputId, rule, all)
      : applyTiming(store, inputId, keys.value, rule, all)
    error.value = false
  } catch {
    error.value = true
  }
}
const fps = ref<30 | 60>(30)
const resolution = ref<0 | 1080 | 2160>(0)
const audio = ref<HTMLInputElement>()
const filename = ref('')
const selectedAudio = ref<File>()
const stored = useSceneComputed(() => {
  const n = store.graph.getNode(inputId)
  return n && readSoundtrack(n)
})
let audioRequest = 0
async function selectAudio() {
  stop()
  trim.value = 0
  lengthMs.value = 0
  const request = ++audioRequest
  selectedAudio.value = undefined
  filename.value = ''
  const files = Array.from(audio.value?.files ?? [])
  try {
    if (files.length > 8 || files.reduce((sum, file) => sum + file.size, 0) > 16777216)
      throw new Error('Tracks too large')
    const file =
      files.length < 2
        ? files[0]
        : new File([mixTracks(await Promise.all(files.map((f) => f.arrayBuffer())))], 'mix.wav', {
            type: 'audio/wav'
          })
    if (audioRequest !== request) return
    selectedAudio.value = file
    filename.value = files.map((f) => f.name).join(' + ')
    error.value = false
  } catch {
    if (request === audioRequest) error.value = true
  }
}
function loadAudio() {
  const clip = stored.value
  if (!clip) return
  clearAudio()
  selectedAudio.value = new File([new Uint8Array(clip.bytes)], 'soundtrack.wav', {
    type: 'audio/wav'
  })
  filename.value = 'soundtrack.wav'
  trim.value = clip.trim ?? 0
  lengthMs.value = clip.length ?? 0
  offset.value = clip.offset
  volume.value = clip.volume
}
async function shareAudio(remove = false) {
  const id = inputId
  const n = store.graph.getNode(id)
  if (!n || busy.value) return
  const data = n.pluginData
  const file = selectedAudio.value
  busy.value = true
  error.value = false
  try {
    if (!remove && (!file || file.size > 1048576 || offset.value >= duration.value))
      throw new Error('Invalid shared clip')
    const clip =
      remove || !file
        ? undefined
        : {
            offset: offset.value,
            trim: trim.value,
            length: lengthMs.value,
            volume: volume.value,
            bytes: new Uint8Array(await file.arrayBuffer())
          }
    const live = store.graph.getNode(id)
    if (
      !live ||
      live.locked ||
      live.pluginData !== data ||
      inputId !== id ||
      !resolveEditorProfile(store.state).edits
    )
      throw new Error('Changed layer')
    store.updateNodeWithUndo(
      id,
      { pluginData: writeSoundtrack(live, clip) },
      'Change shared soundtrack'
    )
    if (remove) clearAudio()
  } catch {
    error.value = true
  } finally {
    busy.value = false
  }
}
const volume = ref(80)
const offset = ref(0),
  trim = ref(0),
  lengthMs = ref(0)
function clearAudio() {
  audioRequest++
  stop()
  selectedAudio.value = undefined
  if (audio.value) audio.value.value = ''
  filename.value = ''
  trim.value = 0
  lengthMs.value = 0
  offset.value = 0
  volume.value = 80
}
watch(() => inputId, clearAudio)
function renderScale(node: { width: number; height: number }, video: boolean, gif: boolean) {
  const longest = Math.max(node.width, node.height)
  const shortest = Math.min(node.width, node.height)
  if (shortest < 1 || !Number.isFinite(longest))
    throw new Error('Unable to complete Timeline Panel operation')
  const videoScale =
    video && resolution.value
      ? Math.min((resolution.value * 16) / 9 / longest, resolution.value / shortest)
      : Math.min(1, 1440 / longest)
  return gif
    ? Math.min(
        1,
        480 / longest,
        Math.sqrt(23000000 / (node.width * node.height * (Math.ceil(duration.value / 100) + 1)))
      )
    : videoScale
}
function resumeAt() {
  return position.value >= duration.value ? 0 : position.value
}
async function render(format: 'play' | 'svg' | 'webm' | 'mp4' | 'gif') {
  const node = store.graph.getNode(inputId)
  if (!node || busy.value || !valid.value || !handoff.assets) return
  stop()
  const job = new AbortController()
  transfer = job
  error.value = false
  busy.value = true
  const track = keys.value.map(copyKey)
  let context: AudioContext | undefined
  try {
    const video = format === 'mp4' || format === 'webm'
    const file = (video || format === 'play') && volume.value > 0 ? selectedAudio.value : undefined
    if (file) {
      context = new AudioContext()
      await context.resume()
      job.signal.throwIfAborted()
    }
    const sound =
      file && context
        ? {
            file,
            context,
            volume: volume.value,
            offset: offset.value,
            trim: trim.value,
            length: lengthMs.value
          }
        : undefined
    const scale = renderScale(node, video, format === 'gif')
    const image = await store.renderExportImage(
      [node.id],
      scale,
      'PNG',
      store.state.currentPageId,
      { useAbsoluteBounds: true }
    )
    if (!image) throw new Error('Unable to complete Timeline Panel operation')
    const data = await png(image)
    job.signal.throwIfAborted()
    url.value = data
    if (format === 'play') {
      const resume = resumeAt()
      if (sound && reduced.value !== 'reduce') {
        const play = await soundtrack(null, sound, duration.value, resume)
        job.signal.throwIfAborted()
        play()
        preview = context
        context = undefined
      }
      const elapsed = mediaClock(preview, resume)
      function step() {
        position.value =
          reduced.value === 'reduce' ? duration.value : Math.min(duration.value, elapsed())
        if (position.value < duration.value) playback = requestAnimationFrame(step)
        else stop()
      }
      step()
    } else if (format === 'svg') {
      downloadBlob(
        new TextEncoder().encode(motionSVG(data, node.width, node.height, track)),
        'motion.svg',
        'image/svg+xml'
      )
    } else {
      const source = new Image()
      source.src = data
      await source.decode()
      const bytes = await recordMotion(source, track, format, job.signal, fps.value, sound)
      job.signal.throwIfAborted()
      downloadBlob(bytes, 'motion.' + format, format === 'gif' ? 'image/gif' : 'video/' + format)
    }
  } catch {
    error.value = !job.signal.aborted
  } finally {
    if (context) void context.close()
    busy.value = false
  }
}
</script>
<template>
  <details
    data-test-id="timeline"
    class="grid gap-2"
    @toggle="!($event.target as HTMLDetailsElement).open && stop()"
  >
    <summary>{{ ru ? 'Шкала движения' : 'Motion timeline' }}</summary>
    <LayerTracks
      :id="inputId"
      :ru="ru"
      :draft="valid ? keys : []"
      @load="keys = $event.map(copyKey)"
    />
    <details>
      <summary>{{ ru ? 'Правила времени и кривых' : 'Timing and easing rules' }}</summary>
      <p>
        {{
          ru
            ? 'Выберите верхний фрейм. Число ключей должно совпадать. Локальные изменения времени сохранятся.'
            : 'Select a top-level frame with matching key count. Local timing overrides are preserved.'
        }}
      </p>
      <input
        v-model="ruleName"
        maxlength="60"
        :aria-label="ru ? 'Имя правила' : 'Rule name'"
        class="w-full border"
      />
      <TeamTemplates kind="motionRules" :ru="ru" :content="timing" @load="previewRule" />
      <button :disabled="busy || !timing" @click="bindRule(false)">
        {{ ru ? 'Связать фрейм' : 'Bind this frame' }}
      </button>
      <button :disabled="busy || !timing" @click="bindRule(true)">
        {{ ru ? 'Обновить связанные на странице' : 'Update linked frames on page' }}
      </button>
      <small>{{
        ru
          ? 'Переход по клику на фрейме, два ключа до 10 с'
          : 'Animated frame click, two keys up to 10 s'
      }}</small>
      <button :disabled="busy || !timing || keys.length !== 2" @click="bindRule(false, true)">
        {{ ru ? 'Связать переход' : 'Bind click transition' }}
      </button>
      <button :disabled="busy || !timing || keys.length !== 2" @click="bindRule(true, true)">
        {{ ru ? 'Обновить связанные переходы' : 'Update linked click transitions' }}
      </button>
      <span v-if="affected">{{ ru ? 'Изменено' : 'Updated' }} {{ affected }}</span>
    </details>
    <GeneratePlan
      kind="motion"
      :ru="ru"
      :example="'[{&quot;ms&quot;:0,&quot;x&quot;:-25,&quot;y&quot;:0,&quot;opacity&quot;:0},{&quot;ms&quot;:500,&quot;x&quot;:0,&quot;y&quot;:0,&quot;opacity&quot;:1}]'"
      :validate="(json) => JSON.stringify(parseTrack(json))"
      @apply="keys = parseTrack($event)"
    />
    <small>{{
      ru
        ? 'Положение в процентах. Прозрачность от 0 до 1. Звук доступен для видео.'
        : 'Position in percent. Opacity from 0 to 1. Audio is available for movies.'
    }}</small>
    <fieldset :disabled="busy" class="grid min-w-0 grid-cols-1 gap-2">
      <div class="grid grid-cols-[1.4fr_1fr_1fr_1fr_1.25rem] gap-1 text-center">
        <span>{{ ru ? 'мс' : 'ms' }}</span
        ><span>X</span><span>Y</span><span>α</span>
      </div>
      <div
        v-for="(item, i) in keys"
        :key="i"
        class="grid grid-cols-[1.4fr_1fr_1fr_1fr_1.25rem] gap-1"
      >
        <input
          v-for="field in ['ms', 'x', 'y', 'opacity'] as const"
          :key="field"
          v-model.number="item[field]"
          type="number"
          :step="field === 'opacity' ? 0.1 : 1"
          :aria-label="
            (ru ? { ms: 'Время, мс', x: 'X', y: 'Y', opacity: 'Непрозрачность' }[field] : field) +
            ' ' +
            (i + 1)
          "
          :disabled="i === 0 && field === 'ms'"
          class="min-w-0 bg-transparent px-0.5! text-center"
        />
        <button
          :disabled="i === 0 || keys.length <= 2"
          :aria-label="ru ? 'Убрать кадр' : 'Remove keyframe'"
          @click="keys.splice(i, 1)"
        >
          ×
        </button>
        <label v-if="i + 1 < keys.length" class="col-span-5">
          {{ ru ? 'До следующего кадра' : 'To next keyframe' }}
          <select
            class="bg-transparent"
            :value="Array.isArray(item.easing) ? 'custom' : (item.easing ?? 'linear')"
            @change="chooseCurve(item, $event)"
          >
            <option value="custom">{{ ru ? 'Кривая Безье' : 'Custom Bézier' }}</option>
            <option value="linear">{{ ru ? 'Равномерно' : 'Linear' }}</option>
            <option value="smooth">
              {{ ru ? 'Плавный старт и остановка' : 'Ease in and out' }}
            </option>
          </select>
        </label>
        <div
          v-if="i + 1 < keys.length && Array.isArray(item.easing)"
          class="col-span-5 grid grid-cols-4 gap-1"
        >
          <label v-for="(name, j) in ['X1', 'Y1', 'X2', 'Y2']" :key="name"
            >{{ name }}
            <input
              class="w-full bg-transparent"
              type="number"
              min="0"
              max="1"
              step="0.01"
              :aria-label="name + ' ' + (i + 1)"
              v-model.number="item.easing[j]"
            />
          </label>
        </div>
      </div>
      <button
        :disabled="!valid || duration > 29500 || keys.length >= 100"
        @click="keys.push({ ...copyKey(keys[keys.length - 1]), ms: duration + 500 })"
      >
        {{ ru ? 'Добавить кадр' : 'Add keyframe' }}
      </button>
      <small v-if="!valid">{{
        ru ? 'Проверьте порядок времени и диапазоны.' : 'Check times and value ranges.'
      }}</small>
      <button :disabled="!valid" @click="apply()">
        {{ ru ? 'Сохранить дорожку' : 'Save track' }}
      </button>
      <button v-if="saved" @click="apply(true)">
        {{ ru ? 'Удалить дорожку' : 'Remove track' }}
      </button>
      <template v-if="handoff.assets">
        <button :disabled="!valid" @click="render('play')">
          {{ ru ? 'Просмотр' : 'Preview' }}
        </button>
        <div v-if="url" class="overflow-hidden">
          <img
            :src="url"
            alt=""
            class="w-full"
            :style="{
              transform: 'translate(' + frame.x + '%,' + frame.y + '%)',
              opacity: frame.opacity
            }"
          />
        </div>
        <label
          >{{ Math.round(position) }} {{ ru ? 'мс' : 'ms'
          }}<input v-model.number="position" type="range" min="0" :max="duration" @input="stop"
        /></label>
        <label
          >{{ ru ? 'Размер видео' : 'Video size' }}
          <select v-model="resolution">
            <option :value="0">{{ ru ? 'До 1440 пикс.' : 'Up to 1440 px' }}</option>
            <option :value="1080">Full HD · 1920 × 1080</option>
            <option :value="2160">4K · 3840 × 2160</option>
          </select></label
        >
        <label
          >{{ ru ? 'Частота видео' : 'Target video fps' }}
          <select v-model="fps">
            <option :value="30">30</option>
            <option :value="60">60</option>
          </select></label
        >
        <label>
          {{
            ru
              ? 'До 8 WAV, 16 МиБ суммарно. Для сведения нужны PCM16 с одной частотой и числом каналов'
              : 'Up to 8 WAV files, 16 MiB total. Mixing requires PCM16 with matching rates and channels'
          }}
          <PrototypeFile :ru="ru" multiple
            ><input
              ref="audio"
              class="block w-full min-w-0"
              type="file"
              accept=".wav"
              multiple
              @change="selectAudio"
          /></PrototypeFile>
        </label>
        <template v-if="stored">
          <button @click="loadAudio">
            {{ ru ? 'Загрузить звук из документа' : 'Load document audio' }}
          </button>
          <button @click="shareAudio(true)">
            {{ ru ? 'Удалить звук из документа' : 'Delete document audio' }}
          </button>
        </template>
        <template v-if="filename">
          <small>{{ filename }}</small>
          <button :disabled="(selectedAudio?.size ?? 0) > 1048576" @click="shareAudio()">
            {{
              ru
                ? 'Сохранить звук для всех в документе (до 1 МиБ)'
                : 'Share audio in document (up to 1 MiB)'
            }}
          </button>
          <label
            >{{ ru ? 'Начало звука, мс' : 'Audio start (ms)'
            }}<input type="number" v-model.number="offset" min="0" :max="duration - 1"
          /></label>
          <label
            >{{ ru ? 'Обрезать начало, мс' : 'Trim start (ms)'
            }}<input type="number" v-model.number="trim" min="0" max="3600000"
          /></label>
          <label
            >{{ ru ? 'Длина, мс (0 до конца)' : 'Clip length (ms, 0 to end)'
            }}<input type="number" v-model.number="lengthMs" min="0" max="30000"
          /></label>
          <label
            >{{ ru ? 'Громкость' : 'Volume' }} {{ volume }}%<input
              type="range"
              min="0"
              max="100"
              v-model.number="volume"
          /></label>
          <button @click="clearAudio">{{ ru ? 'Убрать звук' : 'Remove audio' }}</button>
        </template>
        <div class="flex flex-wrap justify-between gap-1">
          <button
            v-for="fmt in ['svg', 'gif', 'webm', 'mp4'] as const"
            :key="fmt"
            :disabled="!valid"
            @click="render(fmt)"
          >
            {{ fmt.toUpperCase() }}
          </button>
        </div>
      </template>
    </fieldset>
    <button v-if="busy" @click="stop">{{ ru ? 'Отменить' : 'Cancel' }}</button>
    <p v-if="error" role="alert">
      {{
        ru
          ? 'Проверьте кодек браузера, размер кадра, PCM WAV и начало звука.'
          : 'Check browser codec, frame size, PCM WAV and audio start.'
      }}
    </p>
  </details>
</template>
