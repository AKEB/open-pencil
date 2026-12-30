<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, onScopeDispose, watch, watchEffect, useTemplateRef } from 'vue'

import { handoffProfile, resolveEditorProfile } from '@open-pencil/core'
import { useMessages, useLocale } from '@open-pencil/vue/i18n'
import { vTestId } from '@open-pencil/vue/testing'

import { useAIChat } from '@/app/ai/chat/use'
import { cloudHandoff, isVersionHistoryOpen } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { countIssues } from '@/app/editor/design-check/issues'
import { handoff } from '@/app/editor/handoff/rollout'
import ChatPanel from '@/components/chat/ChatPanel.vue'
import { CloudVersionHistory } from '@/components/cloud/integration'
import propertiesTabsTheme from '@/theme/panel/properties-tabs'

import CodePanel from './CodePanel.vue'
import CommentsPanel from './comments/CommentsPanel.vue'
import DesignCheckPanel from './design-check/DesignCheckPanel.vue'
import DesignPanel from './DesignPanel.vue'
import ZoomDropdown from './editor/ZoomDropdown.vue'
import DeckPlayer from './handoff/DeckPlayer.vue'
import InspectPanel from './handoff/InspectPanel.vue'
import LocalAssistant from './handoff/LocalAssistant.vue'
import PenTip from './handoff/PenTip.vue'
import PrototypePanel from './handoff/PrototypePanel.vue'
import ReviewCard from './handoff/ReviewCard.vue'
import RoomMerge from './handoff/RoomMerge.vue'
import MotionPanel from './motion/panel/MotionPanel.vue'
import AnimatePanel from './slides/animate/AnimatePanel.vue'

const propertiesTabs = tv(propertiesTabsTheme)

const { activeTab } = useAIChat()
const { locale } = useLocale()
const panels = useMessages('panels')
const checkMessages = useMessages('design-check')
const selectedFlow = defineModel<string>('selectedFlow', { default: '' })
const emit = defineEmits<{ playFlow: [id: string] }>()
const slideMessages = useMessages('slides')
const motionMessages = useMessages('panels/motion')
const store = useEditorStore()

const codePanel = useTemplateRef('codePanel')
function showSource(source: 'vue' | 'react') {
  if (disabled.value) return
  activeTab.value = 'code'
  void codePanel.value?.changeSource(source)
}
const cloud = computed(() => cloudHandoff(store))
const disabled = computed(() => handoffProfile(store.state).inspectDisabled)
let checking = false
let closed = false
onScopeDispose(() => {
  closed = true
})
function restrict(blocked: boolean) {
  if (Boolean(disabled.value) !== blocked) store.setHostRestrictions({ inspectDisabled: blocked })
}
async function checkAccess() {
  const api = cloud.value
  if (closed || !api || checking) return
  checking = true
  try {
    const rule = await api.inspector()
    if (!closed && api === cloud.value) restrict(!rule?.manage && !rule?.allowed)
  } catch {
    if (!closed && api === cloud.value) restrict(true)
  } finally {
    checking = false
    if (api !== cloud.value) void checkAccess()
  }
}
watch(
  cloud,
  (api, previous) => {
    if (!api && !previous) return
    restrict(Boolean(api))
    void checkAccess()
  },
  { immediate: true }
)
useIntervalFn(() => {
  if (!document.hidden) void checkAccess()
}, 5000)
const modes = computed(() =>
  handoff.inspect && !disabled.value
    ? (['design', 'prototype', 'inspect'] as const)
    : (['design', 'prototype'] as const)
)
const modeLabels = computed(() => ({
  design: panels.value.design,
  prototype: locale.value === 'ru' ? 'Прототип' : 'Prototype',
  inspect: locale.value === 'ru' ? 'Разработка' : 'Dev Mode'
}))
const inspecting = computed(() => handoffProfile(store.state).inspecting)
const designFile = computed(() => handoffProfile(store.state).design)
function chooseMode(mode: 'design' | 'inspect' | 'prototype') {
  if (mode === 'inspect' && disabled.value) return
  if (inspecting.value) store.leaveCanvasView()
  activeTab.value = mode === 'prototype' ? 'prototype' : 'design'
  if (mode === 'inspect') {
    store.setTool('SELECT')
    store.startInspect()
  }
}
watchEffect(() => {
  if (disabled.value && activeTab.value === 'code') activeTab.value = 'design'
  if (!designFile.value && activeTab.value === 'prototype') activeTab.value = 'design'
})
const tabStyles = propertiesTabs()
/** The Comment tool turns the sidebar into the comments list, as in Figma; the tabs keep their state. */
const commenting = computed(() => store.state.activeTool === 'COMMENT')
/** Version history takes the sidebar while it is open, for the document and a version alike. */
const history = computed(() => isVersionHistoryOpen(store))

/** Whether the document has design lint: a board has none, as FigJam has none. */
const lints = computed(() => resolveEditorProfile(store.state).lint)
/** Whether the document is a deck, whose slides and layers animate. */
const animates = computed(() => resolveEditorProfile(store.state).filmstrip)
// A board opened on the Lint tab, or a design on the Animate tab, shows Design instead.
watchEffect(() => {
  if (!lints.value && activeTab.value === 'lint') activeTab.value = 'design'
  if (!animates.value && activeTab.value === 'animate') activeTab.value = 'design'
  // A deck animates on its Animate tab, which takes Motion's place.
  if (animates.value && activeTab.value === 'motion') activeTab.value = 'design'
})

/** Errors and warnings on the current page; suggestions do not earn an indicator. */
const problemCount = computed(() => {
  const snapshot = store.designCheck.snapshot.value
  if (!snapshot || snapshot.pageId !== store.state.currentPageId) return null
  const counts = countIssues(snapshot.issues)
  return { total: counts.error + counts.warning, severity: counts.error > 0 ? 'error' : 'warning' }
})
</script>

<template>
  <aside
    data-test-id="properties-panel"
    class="flex min-w-0 flex-1 flex-col overflow-hidden border-s border-border bg-panel"
    style="contain: paint layout style"
  >
    <CloudVersionHistory v-if="history" />
    <CommentsPanel v-else-if="commenting" />
    <TabsRoot
      v-show="!commenting && !history"
      v-model="activeTab"
      class="flex min-h-0 flex-1 flex-col"
    >
      <div
        v-if="designFile"
        class="flex shrink-0 gap-1 border-b border-border p-1.5 text-2xs text-muted"
      >
        <button
          v-for="mode in modes"
          :key="mode"
          v-test-id="'mode-' + mode"
          :aria-pressed="
            inspecting
              ? mode === 'inspect'
              : activeTab === 'prototype'
                ? mode === 'prototype'
                : mode === 'design'
          "
          class="min-w-0 flex-auto rounded px-0.5 py-1.5 font-medium hover:bg-accent/10 aria-pressed:bg-accent/15 aria-pressed:text-accent"
          @click="chooseMode(mode)"
        >
          {{ modeLabels[mode] }}
        </button>
      </div>
      <TabsList v-if="activeTab !== 'prototype'" :class="tabStyles.list()">
        <TabsTrigger
          value="design"
          data-test-id="properties-tab-design"
          :class="tabStyles.trigger({ class: 'min-w-0 shrink' })"
        >
          <span class="truncate">{{
            inspecting ? (locale === 'ru' ? 'Свойства' : 'Inspect') : panels.design
          }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="!animates && !inspecting"
          value="motion"
          data-test-id="properties-tab-motion"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-diamond :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ motionMessages.motion }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="animates && !inspecting"
          value="animate"
          data-test-id="properties-tab-animate"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-wand-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ slideMessages.animate }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="!disabled"
          value="code"
          data-test-id="properties-tab-code"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-code :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.code }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="!inspecting"
          value="ai"
          data-test-id="properties-tab-ai"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.ai }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="lints && !inspecting"
          value="lint"
          data-test-id="properties-tab-lint"
          :aria-label="
            problemCount?.total
              ? `${checkMessages.tab}, ${checkMessages.tabCount({ count: problemCount.total })}`
              : checkMessages.tab
          "
          :class="tabStyles.trigger()"
        >
          <!-- Errors and warnings tint the icon, which costs no room in a full row. -->
          <icon-lucide-list-checks
            :data-severity="problemCount?.total ? problemCount.severity : undefined"
            :class="tabStyles.icon()"
            aria-hidden="true"
          />
          <span :class="tabStyles.label()">{{ checkMessages.tab }}</span>
        </TabsTrigger>
        <ZoomDropdown v-if="activeTab === 'design'" />
      </TabsList>

      <TabsContent
        value="design"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'design'"
      >
        <InspectPanel v-if="inspecting" @code="showSource" />
        <template v-else>
          <DeckPlayer v-if="!designFile && handoff.assets" :ru="locale === 'ru'" />
          <LocalAssistant
            v-if="!designFile && handoff.edit && resolveEditorProfile(store.state).edits"
            :ru="locale === 'ru'"
            class="max-h-[50%] overflow-auto p-3 text-xs"
          />
          <PenTip
            v-if="designFile && resolveEditorProfile(store.state).edits"
            :ru="locale === 'ru'"
          />
          <RoomMerge
            v-if="cloud && designFile && handoff.edit && resolveEditorProfile(store.state).edits"
            :ru="locale === 'ru'"
          />
          <ReviewCard
            v-if="designFile && handoff.inspect && resolveEditorProfile(store.state).edits"
            :ru="locale === 'ru'"
          />
          <DesignPanel />
        </template>
      </TabsContent>

      <TabsContent value="prototype" class="flex min-h-0 flex-1 flex-col">
        <PrototypePanel
          v-model:selected-flow="selectedFlow"
          @play-flow="emit('playFlow', $event)"
          v-if="activeTab === 'prototype'"
        />
      </TabsContent>
      <TabsContent
        value="motion"
        class="flex min-h-0 flex-1 flex-col"
        :hidden="activeTab !== 'motion'"
      >
        <MotionPanel v-if="activeTab === 'motion'" />
      </TabsContent>

      <TabsContent
        v-if="animates && !inspecting"
        value="animate"
        class="flex min-h-0 flex-1 flex-col"
        :hidden="activeTab !== 'animate'"
      >
        <AnimatePanel v-if="activeTab === 'animate'" />
      </TabsContent>

      <TabsContent
        v-if="!disabled"
        value="code"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'code'"
      >
        <CodePanel ref="codePanel" :active="activeTab === 'code'" />
      </TabsContent>

      <TabsContent
        value="lint"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'lint'"
      >
        <DesignCheckPanel :active="activeTab === 'lint'" />
      </TabsContent>

      <TabsContent
        value="ai"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'ai'"
      >
        <ChatPanel />
      </TabsContent>
    </TabsRoot>
  </aside>
</template>
