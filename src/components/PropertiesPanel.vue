<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, watchEffect, useTemplateRef } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useMessages } from '@open-pencil/vue/i18n'

import { useAIChat } from '@/app/ai/chat/use'
import { isVersionHistoryOpen } from '@/app/cloud/integration'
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
import InspectPanel from './handoff/InspectPanel.vue'
import PrototypePanel from './handoff/PrototypePanel.vue'

const propertiesTabs = tv(propertiesTabsTheme)

const { activeTab } = useAIChat()
const panels = useMessages('panels')
const checkMessages = useMessages('design-check')
const store = useEditorStore()

const codePanel = useTemplateRef('codePanel')
function showSource(source: 'vue' | 'react') {
  activeTab.value = 'code'
  void codePanel.value?.changeSource(source)
}
const modes = handoff.inspect
  ? (['design', 'prototype', 'inspect'] as const)
  : (['design', 'prototype'] as const)
const inspecting = computed(() => store.state.canvasView.id === 'inspect')
const designFile = computed(() => store.state.documentKind === 'design')
function chooseMode(mode: 'design' | 'inspect' | 'prototype') {
  if (inspecting.value) store.leaveCanvasView()
  activeTab.value = mode === 'prototype' ? 'prototype' : 'design'
  if (mode === 'inspect') {
    store.setTool('SELECT')
    store.startInspect()
  }
}
watchEffect(() => {
  if (!designFile.value && activeTab.value === 'prototype') activeTab.value = 'design'
})
const tabStyles = propertiesTabs()
/** The Comment tool turns the sidebar into the comments list, as in Figma; the tabs keep their state. */
const commenting = computed(() => store.state.activeTool === 'COMMENT')
/** Version history takes the sidebar while it is open, for the document and a version alike. */
const history = computed(() => isVersionHistoryOpen(store))

/** Whether the document has design lint: a board has none, as FigJam has none. */
const lints = computed(() => resolveEditorProfile(store.state).lint)
// A board opened on the Lint tab shows Design instead.
watchEffect(() => {
  if (!lints.value && activeTab.value === 'lint') activeTab.value = 'design'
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
          :data-test-id="'mode-' + mode"
          :aria-pressed="
            inspecting
              ? mode === 'inspect'
              : activeTab === 'prototype'
                ? mode === 'prototype'
                : mode === 'design'
          "
          class="flex-1 rounded px-1 py-1.5 font-medium hover:bg-accent/10 aria-pressed:bg-accent/15 aria-pressed:text-accent"
          @click="chooseMode(mode)"
        >
          {{ mode === 'inspect' ? 'Dev Mode' : mode === 'prototype' ? 'Prototype' : panels.design }}
        </button>
      </div>
      <TabsList v-if="activeTab !== 'prototype'" :class="tabStyles.list()">
        <TabsTrigger
          value="design"
          data-test-id="properties-tab-design"
          :class="tabStyles.trigger()"
        >
          {{ inspecting ? 'Inspect' : panels.design }}
        </TabsTrigger>
        <TabsTrigger value="code" data-test-id="properties-tab-code" :class="tabStyles.trigger()">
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
        <DesignPanel v-else />
      </TabsContent>

      <TabsContent value="prototype" class="flex min-h-0 flex-1 flex-col">
        <PrototypePanel v-if="activeTab === 'prototype'" />
      </TabsContent>
      <TabsContent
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
