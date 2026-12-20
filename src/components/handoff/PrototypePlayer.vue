<script setup lang="ts">
import { useEventListener, useElementSize } from '@vueuse/core'
import { computed, shallowRef, ref, watch, onMounted, useTemplateRef, onBeforeUnmount } from 'vue'

import { extractPageContext } from '@open-pencil/core/io'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { useLocale } from '@open-pencil/vue/i18n'
import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { isCloudBinding } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { executeLogic } from '@/app/editor/handoff/logic'
import {
  descendants,
  externalLink,
  instanceOf,
  rulesFor,
  sceneFor,
  scrollDistance,
  scrollScene,
  type Step
} from '@/app/editor/handoff/playback'
import { screens, flowsFor } from '@/app/editor/handoff/prototype'
import { requireNode } from '@/app/editor/handoff/require-node'
import SessionPoll from '@/components/collab-panel/SessionPoll.vue'

import PlaybackMedia from './PlaybackMedia.vue'
import PrototypeScreen from './PrototypeScreen.vue'
const { start: inputStart } = defineProps<{ start: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useEditorStore()
const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
useOverlayOpen(true)
const dialog = useTemplateRef('dialog')
const start = ref(inputStart)
const current = ref(inputStart)
const retry = ref(0)
const history = ref<string[]>([])
const answers = ref<Record<number, string>>({})
function answer(slot: number, value: string) {
  answers.value[slot] = value.slice(0, 128)
}
const runId = ref(0)
const actual = ref(false)
const page = store.state.currentPageId
const graphRef = shallowRef(sceneFor(store.graph, page))
const frames = screens(store.graph, page)
const flows = flowsFor(frames)
const area = useTemplateRef('area')
const size = useElementSize(area)
const hints = ref(false)
const inspect = ref(false)
const sessionValues = computed(() => {
  void revision.value
  if (!inspect.value) return []
  const graph = graphRef.value
  return graph.getLiveVariables().map((v) => {
    const collection = graph.variableCollections.get(v.collectionId)
    const mode = graph.getNodeVariableModeId(top.value, v.collectionId)
    const value = graph.resolveVariableForNode(top.value, v.id)
    const swatch = typeof value === 'object' && 'r' in value ? colorToHex8(value) : undefined
    return {
      id: v.id,
      name: v.name,
      collection: collection?.name,
      mode: collection?.modes.find((m) => m.modeId === mode)?.name,
      swatch,
      value: swatch ?? (typeof value === 'object' ? v.type : String(value ?? '—'))
    }
  })
})
const device = ref('auto')
const landscape = ref(false)
const revision = ref(0)
const swaps = ref(0)
const beforeSwap = shallowRef<SceneGraph>()
const stack = ref<string[]>([])
const step = shallowRef<Step>()
const error = ref(false)
const origins = { x: new Map<string, number>(), y: new Map<string, number>() }
const offsets = new Map<string, number>()
const top = computed(() => stack.value.at(-1) ?? current.value)
const frame = computed(() => requireNode(graphRef.value, current.value))
const visible = computed(() => [
  frame.value,
  ...stack.value.map((id) => requireNode(graphRef.value, id))
])
const dimensions = computed(() => {
  const b = getAxisAlignedWorldBounds(frame.value, graphRef.value)
  if (device.value === 'auto') return b
  const [width, height] = device.value.split('x').map(Number)
  return landscape.value ? { width: height, height: width } : { width, height }
})
const scale = computed(() =>
  actual.value
    ? 1
    : Math.min(
        size.width.value / dimensions.value.width,
        size.height.value / dimensions.value.height
      ) || 1
)
function align(first: boolean, last: boolean) {
  if (first) return 'flex-start'
  return last ? 'flex-end' : 'center'
}
function overlayStyle(n: SceneNode) {
  const anchor = n.prototypeOverlay?.anchor ?? 'CENTER'
  return {
    backgroundColor: 'rgba(0,0,0,' + (n.prototypeOverlay?.dim ?? 0.4) + ')',
    alignItems: align(anchor.startsWith('TOP'), anchor.startsWith('BOTTOM')),
    justifyContent: align(anchor.endsWith('LEFT'), anchor.endsWith('RIGHT'))
  }
}
// sceneVersion also changes on a canvas resize. Invalidate the snapshot on document edits.
const invalidate = () => emit('close')
watch([() => store.state.currentPageId, () => store.graph], invalidate)
onBeforeUnmount(
  store.graph.onNodeEvents({
    created: invalidate,
    updated: invalidate,
    deleted: invalidate,
    reordered: invalidate,
    reparented: invalidate
  })
)
const paused = ref(false)
const automatic = { remaining: 100 }
function resetLimit() {
  paused.value = false
  automatic.remaining = 100
}
const timers = new Set<number>()
function cancel() {
  timers.forEach((t) => window.clearTimeout(t))
  timers.clear()
}
watch(top, cancel, { flush: 'sync' })
let readyFor = ''
watch(
  top,
  () => {
    readyFor = ''
  },
  { flush: 'sync' }
)
function ready(id: string) {
  if (top.value !== id || readyFor === id) return
  readyFor = id
  const g = graphRef.value
  for (const n of descendants(g, requireNode(g, id)))
    for (const rule of rulesFor(g, n)) {
      if (paused.value || rule.trigger !== 'AFTER_TIMEOUT') continue
      const timer = window.setTimeout(
        () => {
          timers.delete(timer)
          if (top.value === id) run(n, rule.actions, false, true)
        },
        Math.max(100, Math.min(600000, rule.delay ?? 800))
      )
      timers.add(timer)
    }
}
function restart() {
  answers.value = {}
  runId.value++
  resetLimit()
  cancel()
  readyFor = ''
  error.value = false
  offsets.clear()
  origins.x.clear()
  origins.y.clear()
  stack.value = []
  history.value = []
  current.value = start.value
  graphRef.value = sceneFor(store.graph, page)
  beforeSwap.value = undefined
  step.value = undefined
  retry.value++
}
function back() {
  error.value = false
  if (stack.value.length) {
    stack.value.pop()
    ready(top.value)
    return
  }
  const id = history.value.pop()
  if (id) current.value = id
}
function scroll(amount: number, dx = 0, source?: SceneNode) {
  const g = graphRef.value
  for (const axis of ['x', 'y'] as const) {
    const delta = axis === 'x' ? dx : amount
    if (!delta) continue
    let n = source ?? g.getNode(top.value)
    while (n) {
      const root = n.id === top.value
      if (root || (n.type === 'FRAME' && n.clipsContent)) {
        const key = axis + n.id
        const offset = offsets.get(key) ?? 0
        const next = scrollScene(g, n, delta, offset, axis, origins[axis])
        if (next !== offset) {
          offsets.set(key, next)
          revision.value++
          break
        }
      }
      if (root) break
      n = g.getNode(n.parentId ?? '')
    }
  }
}
function scrollToLayer(g: SceneGraph, dest: SceneNode) {
  const root = requireNode(g, top.value)
  if (!descendants(g, root).includes(dest)) error.value = true
  else {
    let child = dest
    let parent = g.getNode(dest.parentId ?? '')
    while (parent) {
      if (parent === root || (parent.type === 'FRAME' && parent.clipsContent)) {
        for (const axis of ['x', 'y'] as const) {
          const key = axis + parent.id
          const offset = offsets.get(key) ?? 0
          const next = scrollScene(
            g,
            parent,
            scrollDistance(g, parent, child, axis),
            offset,
            axis,
            origins[axis]
          )
          if (next !== offset) {
            offsets.set(key, next)
            revision.value++
          }
        }
        child = parent
      }
      if (parent === root) break
      parent = g.getNode(parent.parentId ?? '')
    }
  }
}
function openFrame(a: Step, dest: SceneNode) {
  if (a.kind === 'OVERLAY' || a.kind === 'SWAP') {
    if (visible.value.some((f) => f.id === dest.id) || stack.value.length >= 12) return
    if (a.kind === 'SWAP' && stack.value.length) stack.value.splice(-1, 1, dest.id)
    else stack.value.push(dest.id)
  } else if (a.kind === 'NAVIGATE') {
    stack.value = []
    if (current.value !== dest.id) {
      history.value.push(current.value)
      if (history.value.length > 200) history.value.shift()
      current.value = dest.id
    }
  }
}
function run(source: SceneNode, actions: Step[], explicit: boolean, timed = false) {
  if (!timed) resetLimit()
  const g = graphRef.value
  error.value = false
  try {
    for (const a of executeLogic(g, source.id, actions, () => revision.value++, 0, automatic)) {
      const dest = g.getNode(a.target ?? '')
      step.value = a
      if (a.kind === 'BACK') {
        back()
        continue
      }
      if (a.kind === 'CLOSE') {
        if (stack.value.length) back()
        continue
      }
      if (a.kind === 'URL') {
        const href = externalLink(a.url)
        if (explicit && href) {
          window.open(href, '_blank', 'noopener,noreferrer')
          explicit = false
        } else error.value = true
        continue
      }
      if (!dest) {
        error.value = true
        break
      }
      if (a.kind === 'SCROLL_TO') {
        scrollToLayer(g, dest)
        continue
      }
      if (a.kind === 'SWAP_STATE') {
        const instance = instanceOf(g, source)
        if (instance && dest.type === 'COMPONENT') {
          beforeSwap.value =
            a.motion === 'SMART_ANIMATE'
              ? extractPageContext(g, page, [top.value], { shareTables: true })
              : undefined
          g.swapInstanceComponent(instance.id, dest.id)
          swaps.value++
          revision.value++
        } else error.value = true
        continue
      }
      if (!frames.some((f) => f.id === dest.id)) {
        error.value = true
        break
      }
      openFrame(a, dest)
    }
  } catch {
    if (automatic.remaining < 0) {
      paused.value = true
      cancel()
      return
    }
    error.value = true
  }
}
function trigger(n: SceneNode, event: string, explicit: boolean) {
  const g = graphRef.value
  let node: SceneNode | undefined = n
  const events: string[] = [event]
  if (event === 'ON_PRESS') events.push('MOUSE_DOWN')
  if (event === 'MOUSE_ENTER') events.push('MOUSE_IN', 'ON_HOVER')
  if (event === 'MOUSE_LEAVE') events.push('MOUSE_OUT')
  while (node) {
    const matches = rulesFor(g, node).filter((r) => events.includes(r.trigger))
    if (matches.length) {
      run(
        node,
        matches.flatMap((r) => r.actions),
        explicit
      )
      return
    }
    if (node.id === top.value) return
    node = g.getNode(node.parentId ?? '')
  }
}
function usesFieldKeyboard(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement) {
    if (e.key === 'Escape') {
      e.preventDefault()
      dialog.value?.focus()
    }
    return true
  }
  return e.target instanceof HTMLTableRowElement && e.key !== 'Escape'
}
function keydown(e: KeyboardEvent) {
  if (!dialog.value?.open || (e.target instanceof Element && !dialog.value.contains(e.target)))
    return
  if (usesFieldKeyboard(e)) return
  e.stopImmediatePropagation()
  if (e.target instanceof HTMLMediaElement && e.key !== 'Escape') return
  if (e.key === 'Escape') {
    e.preventDefault()
    if (stack.value.length) back()
    else emit('close')
    return
  }
  if (e.target instanceof HTMLSelectElement || e.ctrlKey || e.metaKey || e.altKey || e.repeat)
    return
  const g = graphRef.value
  for (const n of descendants(g, requireNode(g, top.value))) {
    const rule = rulesFor(g, n).find(
      (r) => r.trigger === 'ON_KEY_DOWN' && (r.key ?? 13) === e.keyCode
    )
    if (rule) {
      e.preventDefault()
      run(n, rule.actions, e.isTrusted)
      return
    }
  }
  if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
    e.preventDefault()
    back()
  }
}
useEventListener(window, 'keydown', keydown, { capture: true })
let poll = 0
let focused = true
useEventListener(window, 'pointerdown', () => {
  focused = true
})
const calibrating = ref(false)
const padCount = ref(0)
const activeButtons = ref('')
let pads = new Map<number, { id: string; keys: Set<number> }>()
function resetControllers() {
  pads.clear()
  padCount.value = 0
  activeButtons.value = ''
}
useEventListener(window, 'blur', () => {
  focused = false
  resetControllers()
})
useEventListener(window, 'focus', () => {
  focused = true
  resetControllers()
})
useEventListener(document, 'visibilitychange', resetControllers)
useEventListener(window, 'gamepaddisconnected', (e: GamepadEvent) => pads.delete(e.gamepad.index))
function controllerKeys(pad: Gamepad, previous?: { keys: Set<number> }) {
  const keys = new Set<number>()
  for (const [i, b] of pad.buttons.entries()) {
    // Standard analog triggers can keep reporting "pressed" near rest.
    const trigger = (i === 6 || i === 7) && Number.isFinite(b.value)
    if (trigger ? b.value >= (previous?.keys.has(i) ? 0.35 : 0.65) : b.pressed) keys.add(i)
  }
  const [x = 0, y = 0] = pad.axes ?? []
  for (const [i, value] of [-y, y, -x, x].entries()) {
    if (value >= (previous?.keys.has(i + 12) ? 0.35 : 0.65)) keys.add(i + 12)
  }
  return keys
}
function readControllers() {
  const next = new Map<number, { id: string; keys: Set<number> }>()
  const pressed = new Set<number>()
  for (const pad of navigator.getGamepads()) {
    if (!pad?.connected || pad.mapping !== 'standard') continue
    const previous = pads.get(pad.index)
    const keys = controllerKeys(pad, previous?.id === pad.id ? previous : undefined)
    if (previous && previous.id === pad.id) {
      for (const key of keys) if (!previous.keys.has(key)) pressed.add(key)
    }
    next.set(pad.index, { id: pad.id, keys })
  }
  pads = next
  padCount.value = next.size
  if (calibrating.value) {
    activeButtons.value = Array.from(
      next,
      ([index, pad]) => 'P' + (index + 1) + ' · ' + ([...pad.keys].join(' + ') || '—')
    ).join(' / ')
    return undefined
  }
  return pressed
}
function controllerFrame() {
  try {
    const pressed = readControllers()
    if (
      pressed?.size &&
      focused &&
      !document.hidden &&
      dialog.value?.open &&
      !document.activeElement?.closest('input,textarea,select,[contenteditable]')
    ) {
      const graph = graphRef.value
      for (const node of descendants(graph, requireNode(graph, top.value))) {
        const rule = rulesFor(graph, node).find(
          (r) => r.trigger === 'GAMEPAD_BUTTON' && pressed.has(r.key ?? 0)
        )
        if (rule) {
          run(node, rule.actions, false)
          break
        }
      }
    }
  } catch {
    resetControllers()
  }
  poll = requestAnimationFrame(controllerFrame)
}
onMounted(() => {
  if (typeof navigator.getGamepads === 'function') {
    try {
      controllerFrame()
    } catch {
      console.warn('Gamepad input unavailable in this browser context')
    }
  }
  dialog.value?.showModal()
  dialog.value?.focus()
})
onBeforeUnmount(() => {
  cancel()
  cancelAnimationFrame(poll)
  dialog.value?.close()
})
function chooseFlow(id: string) {
  start.value = id
  restart()
}
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      data-test-id="prototype-player"
      class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-canvas p-0 text-white open:flex open:flex-col"
      @cancel.prevent="emit('close')"
      @keydown.stop
      @keyup.stop
    >
      <header class="flex flex-wrap items-center gap-3 bg-panel px-5 py-3 text-xs">
        <button
          :disabled="!history.length && !stack.length"
          class="disabled:opacity-40"
          @click="back"
        >
          ← {{ ru ? 'Назад' : 'Back' }}
        </button>
        <button
          v-if="padCount || calibrating"
          data-test-id="controller-check"
          :aria-pressed="calibrating"
          @click="calibrating = !calibrating"
        >
          {{
            calibrating
              ? ru
                ? 'Завершить проверку'
                : 'End controller test'
              : ru
                ? 'Проверить геймпад'
                : 'Test controller'
          }}
        </button>
        <span v-if="calibrating" data-test-id="controller-sample"
          >{{ ru ? 'Переходы с геймпада отключены' : 'Controller actions paused' }} ·
          {{ activeButtons || (ru ? 'Нет связи' : 'Disconnected') }}</span
        >
        <SessionPoll v-if="isCloudBinding(store.getStorageBinding())" />
        <button @click="restart">↻ {{ ru ? 'Сначала' : 'Restart' }}</button>
        <select
          v-if="flows.length > 1 || (flows.length && !flows.some((f) => f.id === start))"
          data-test-id="player-flow"
          class="max-w-[30%] rounded bg-hover p-1"
          :aria-label="ru ? 'Сценарий' : 'Flow'"
          :value="start"
          @change="chooseFlow(($event.target as HTMLSelectElement).value)"
        >
          <option v-if="!flows.some((f) => f.id === start)" :value="start">
            {{ graphRef.getNode(start)?.name }}
          </option>
          <option v-for="flow in flows" :key="flow.id" :value="flow.id">{{ flow.name }}</option>
        </select>
        <strong class="flex-1 truncate text-center">{{ frame?.name }}</strong>
        <select
          data-test-id="player-device"
          class="rounded bg-hover p-1"
          v-model="device"
          :aria-label="ru ? 'Устройство' : 'Device'"
        >
          <option value="auto">{{ ru ? 'Фрейм' : 'Frame' }}</option>
          <option value="390x844">390 × 844</option>
          <option value="768x1024">768 × 1024</option>
          <option value="1440x900">1440 × 900</option>
        </select>
        <button v-if="device !== 'auto'" @click="landscape = !landscape">
          ⟳ {{ ru ? 'Повернуть' : 'Rotate' }}
        </button>
        <button :aria-pressed="hints" :class="{ 'text-accent': hints }" @click="hints = !hints">
          {{ ru ? 'Активные зоны' : 'Hotspots' }}
        </button>
        <button
          v-if="graphRef.variables.size"
          data-test-id="player-variables"
          :aria-pressed="inspect"
          :class="{ 'text-accent': inspect }"
          @click="inspect = !inspect"
        >
          {{ ru ? 'Переменные' : 'Variables' }}
        </button>
        <button @click="actual = !actual">{{ actual ? (ru ? 'Вписать' : 'Fit') : '100%' }}</button>
        <button @click="emit('close')">✕ {{ ru ? 'Закрыть' : 'Close' }}</button>
      </header>
      <aside
        v-if="inspect"
        data-test-id="player-values"
        class="absolute inset-e-4 top-16 z-10 grid max-h-[65vh] w-60 gap-3 overflow-auto rounded-lg border border-border bg-panel p-4 text-xs shadow-lg"
      >
        <strong>{{ ru ? 'Значения на экране' : 'Screen values' }}</strong>
        <div v-for="v in sessionValues" :key="v.id" class="grid gap-1 break-words">
          <div class="text-muted">{{ v.collection }} · {{ v.mode }}</div>
          <div class="flex justify-between gap-3">
            <span>{{ v.name }}</span
            ><code class="min-w-0 break-all text-success"
              ><i
                v-if="v.swatch"
                class="me-2 inline-block size-3 rounded-sm align-middle"
                :style="{ backgroundColor: v.swatch }"
              />{{ v.value }}</code
            >
          </div>
        </div>
      </aside>
      <p v-if="paused" role="status" class="p-3 text-center text-sm">
        {{
          ru
            ? 'Автоматическая цепочка остановлена после 100 действий. Нажмите «Сначала».'
            : 'Stopped after 100 actions. Press Restart.'
        }}
      </p>
      <p v-if="error" role="status" class="p-3 text-center text-sm">
        {{ ru ? 'Действие недоступно' : 'Action unavailable' }}
      </p>
      <div ref="area" class="flex min-h-0 flex-1 overflow-auto p-5">
        <div
          :key="retry"
          class="relative m-auto shrink-0 overflow-hidden"
          :class="{ 'bg-hover': device !== 'auto' }"
          :style="{
            width: dimensions.width * scale + 'px',
            height: dimensions.height * scale + 'px'
          }"
        >
          <div
            v-for="(n, i) in visible"
            :key="runId + '/' + i"
            class="absolute inset-0 flex overflow-auto"
            :style="i ? overlayStyle(n) : {}"
            @click.self="i && (n.prototypeOverlay?.outside ?? true) && back()"
          >
            <PrototypeScreen
              :answers="answers"
              @answer="answer"
              :graph="graphRef"
              :frame="n"
              :scale="scale"
              :revision="revision"
              :swaps="swaps"
              :before-swap="beforeSwap"
              :motion="step"
              :active="i === visible.length - 1"
              :hints="hints"
              @ready="ready"
              @error="error = true"
              @scroll="scroll"
              @trigger="trigger"
            />
            <PlaybackMedia
              v-if="i === visible.length - 1"
              :key="n.id + '-' + retry"
              :frame="n"
              :ru="ru"
              @navigate="(target) => run(n, [{ kind: 'NAVIGATE', target }], false, true)"
            />
          </div>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
