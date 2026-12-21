<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { ref, computed, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { usageStorage } from '@/app/cache'
import { cloudHandoff } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { useEditorStore } from '@/app/editor/active-store'
import { pinReview } from '@/app/editor/handoff/checklist'
import {
  dimensions,
  inspectWidget,
  parseWidget,
  widgetFields
} from '@/app/editor/handoff/inspector-widget'
import {
  approvedTeamWidget,
  verifiedCatalog,
  catalog,
  subscriptions,
  updateSubscription
} from '@/app/editor/handoff/widget-catalog'

import CustomInspector from './CustomInspector.vue'
import GeneratePlan from './GeneratePlan.vue'
import TeamTemplates from './TeamTemplates.vue'
const { id: inputId, ru } = defineProps<{ id: string; ru: boolean }>()
const store = useEditorStore()
const cloud = computed(() => cloudHandoff(store))
type API = NonNullable<ReturnType<typeof cloudHandoff>>
const policy = ref<Awaited<ReturnType<API['inspector']>>>()
const statistics = ref<Awaited<ReturnType<API['inspectorReport']>>>()
const allowed = computed(() => !cloud.value || policy.value?.allowed === true)
const opened = ref(false)
async function refresh() {
  const api = cloud.value
  if (!api) return
  try {
    const data = await api.inspector()
    if (api !== cloud.value) return
    policy.value = data
    if (!data?.allowed || (active.value && !data.installed.includes(active.value))) {
      if (active.value) revoked.value = true
      uninstall()
    }
    if (!data?.manage) statistics.value = undefined
  } catch {
    if (api === cloud.value) {
      policy.value = undefined
      statistics.value = undefined
      uninstall()
    }
  }
}
async function audience(event: Event) {
  try {
    await cloud.value?.inspector({ audience: (event.target as HTMLSelectElement).value })
    await refresh()
  } catch {
    failed.value = true
  }
}
async function usage() {
  const api = cloud.value
  try {
    const result = await api?.inspectorReport()
    if (api === cloud.value) statistics.value = result
  } catch {
    statistics.value = undefined
    failed.value = true
  }
}
const key = 'mglabs.inspect.installed.v1'
const signer: string | undefined = import.meta.env.VITE_MGLABS_WIDGET_SIGNER
const restricted = signer !== undefined || import.meta.env.VITE_MGLABS_WIDGET_CATALOG !== undefined
const manifest = ref(restricted ? '' : dimensions)
const items = ref<ReturnType<typeof catalog>>([])
const installed = ref<ReturnType<typeof catalog>>([])
const failed = ref(false)
async function initialize() {
  try {
    const source: string | undefined = import.meta.env.VITE_MGLABS_WIDGET_CATALOG
    items.value =
      signer !== undefined
        ? await verifiedCatalog(
            source ?? '',
            signer,
            import.meta.env.VITE_MGLABS_WIDGET_REVOKED ?? '[]'
          )
        : catalog(source)
    installed.value = subscriptions(items.value, usageStorage.getItem(key))
  } catch {
    failed.value = true
  }
}
void initialize()
const names = computed(() => new Set(installed.value.map((item) => item.id)))
function change(id: string, install: boolean) {
  if (cloud.value) return
  try {
    const next = updateSubscription(items.value, usageStorage.getItem(key), id, install)
    usageStorage.setItem(key, next)
    if (usageStorage.getItem(key) !== next) throw new Error('Storage unavailable')
    installed.value = subscriptions(items.value, next)
    if (!install || restricted) manifest.value = ''
    failed.value = false
  } catch {
    failed.value = true
  }
}
const active = ref('')
const revoked = ref(false)
const approved = computed(() => {
  try {
    return parseWidget(manifest.value)
  } catch {
    return ''
  }
})
function uninstall() {
  if (active.value) manifest.value = restricted ? '' : dimensions
  active.value = ''
}
watch(
  cloud,
  () => {
    policy.value = undefined
    statistics.value = undefined
    uninstall()
    manifest.value = restricted ? '' : dimensions
    if (opened.value) void refresh()
  },
  { flush: 'sync' }
)
function toggle(event: Event) {
  opened.value = (event.target as HTMLDetailsElement).open
  if (opened.value) void refresh()
}
function remove() {
  const revision = active.value
  uninstall()
  if (revision)
    void cloud.value?.inspector({ revision, action: 'remove' }).catch(() => {
      failed.value = true
    })
}
watch(
  manifest,
  () => {
    active.value = ''
    revoked.value = false
  },
  { flush: 'sync' }
)
function confirmWidgetChange(name: string, manifest?: string) {
  return window.confirm(
    manifest
      ? (ru ? 'Опубликовать подписанный инспектор? ' : 'Publish signed inspector? ') +
          name +
          ' · ' +
          widgetFields(manifest)
      : (ru ? 'Отозвать инспектор у команды? ' : 'Withdraw workspace inspector? ') + name
  )
}
async function useApproved(
  item: ReturnType<typeof catalog>[number],
  action: 'publish' | 'withdraw' | 'install'
) {
  const api = cloud.value
  if (!api || !item.revision || !allowed.value || !signer) return
  const name = item.id + '@' + item.revision
  try {
    failed.value = false
    const result = await api.templates('inspector')
    if (api !== cloud.value || !allowed.value) return
    const entry = result.items.find((t) => t.name === name)
    if (action === 'publish') {
      if (!result.manage || !confirmWidgetChange(name, item.manifest)) return
      await api.templates('inspector', {
        name,
        content: item.manifest,
        revision: entry?.revision ?? null
      })
      return
    }
    if (!entry || !approvedTeamWidget(items.value, entry))
      throw new Error('No approved workspace revision')
    if (action === 'install') return await installTeam(entry.content, entry.revision)
    if (!result.manage || !confirmWidgetChange(name)) return
    await api.templates('inspector', { name, revision: entry.revision, content: null })
    if (api === cloud.value) await refresh()
  } catch {
    if (api === cloud.value) failed.value = true
  }
}
async function installTeam(content: string, revision: string) {
  const api = cloud.value
  if (!api || !allowed.value) return
  try {
    const latest = await api.templates('inspector')
    if (
      api !== cloud.value ||
      !allowed.value ||
      !latest?.items.some(
        (item) =>
          item.revision === revision &&
          item.content === content &&
          (!restricted || approvedTeamWidget(items.value, item))
      )
    )
      throw new Error('Withdrawn or modified inspector')
    const value = parseWidget(content)
    if (
      !window.confirm(
        (ru ? 'Разрешить чтение свойств выделения?' : 'Allow reading selection properties?') +
          ' ' +
          widgetFields(value)
      )
    )
      return
    await api.inspector({ revision, action: 'install' })
    await api.inspector({ revision, action: 'run' })
    if (api !== cloud.value || !allowed.value) return
    manifest.value = value
    active.value = revision
    revoked.value = false
    if (!report.value) throw new Error('Cannot render inspector')
  } catch {
    if (api === cloud.value) {
      if (active.value === revision) uninstall()
      failed.value = true
      await api.inspector({ revision, action: 'error' }).catch(() => undefined)
    }
  }
}
let checking = false
async function verify() {
  if ((!opened.value && !active.value) || checking) return false
  await refresh()
  const previous = active.value
  if (!previous || checking) return false
  checking = true
  try {
    const result = await cloudHandoff(store)?.templates('inspector')
    if (
      !result?.items.some(
        (item) =>
          item.revision === previous &&
          parseWidget(item.content) === manifest.value &&
          (!restricted || approvedTeamWidget(items.value, item))
      )
    )
      throw new Error('Withdrawn')
    return active.value === previous
  } catch {
    if (previous === active.value) {
      uninstall()
      revoked.value = true
    }
    return false
  } finally {
    checking = false
  }
}
useIntervalFn(verify, 5000)
const report = useSceneComputed(() => {
  const node = store.graph.getNode(inputId)
  if (
    !allowed.value ||
    !node ||
    !store.state.selectedIds.has(inputId) ||
    store.graph.pageOf(inputId) !== store.state.currentPageId ||
    (cloud.value && !active.value) ||
    (restricted &&
      !cloud.value &&
      !installed.value.some((item) => item.manifest === manifest.value))
  )
    return
  try {
    return inspectWidget(store.graph, node, manifest.value)
  } catch {
    return undefined
  }
})
const canPin = computed(() => {
  const profile = handoffProfile(store.state)
  return profile.design && profile.annotate && !profile.inspectDisabled
})
async function pin() {
  const source = inputId
  const current = manifest.value
  if (cloud.value && !(await verify())) return
  if (
    !allowed.value ||
    !canPin.value ||
    source !== inputId ||
    current !== manifest.value ||
    revoked.value ||
    !report.value ||
    !store.state.selectedIds.has(source)
  )
    return
  const snapshot = report.value
  store.leaveCanvasView()
  const id = pinReview(store, snapshot)
  store.select([id])
  store.zoomToSelection()
}
async function save() {
  if (active.value && !(await verify())) return
  if (!allowed.value || revoked.value || !report.value) return
  downloadBlob(
    new TextEncoder().encode(JSON.stringify(report.value, null, 2)),
    'layer.inspect.json',
    'application/json'
  )
}
</script>
<template>
  <details data-test-id="inspect-widget" @toggle="toggle">
    <summary>{{ ru ? 'Набор свойств для IDE' : 'IDE property set' }}</summary>
    <div v-if="policy?.manage" class="grid gap-1">
      <label
        >{{
          ru
            ? 'Dev Mode, инспекторы и коннекторы команды'
            : 'Dev Mode, workspace inspectors and connectors'
        }}
        <select :value="policy.audience" @change="audience">
          <option value="all">{{ ru ? 'Вся команда' : 'Everyone' }}</option>
          <option value="editors">
            {{ ru ? 'Редакторы и администраторы' : 'Editors and admins' }}
          </option>
          <option value="admins">{{ ru ? 'Администраторы' : 'Admins' }}</option>
          <option value="none">
            {{ ru ? 'Только Dev Mode для администраторов' : 'Admins retain Dev Mode only' }}
          </option>
        </select></label
      >
      <button @click="usage">{{ ru ? 'Показать статистику' : 'Show usage' }}</button>
      <template v-if="statistics">
        <small>{{
          ru
            ? 'Версия · установки / запуски / ошибки / удаления'
            : 'Revision · installs / runs / errors / removals'
        }}</small>
        <p v-for="item in statistics" :key="item.revision">
          {{ item.revision.slice(0, 8) }} · {{ item.install }} / {{ item.run }} / {{ item.error }} /
          {{ item.remove }}
        </p>
      </template>
    </div>
    <small v-if="!allowed">{{
      ru
        ? 'Инспекторы недоступны. Проверьте доступ к команде.'
        : 'Inspectors unavailable. Check workspace access.'
    }}</small>
    <template v-else>
      <section
        v-if="!cloud"
        role="group"
        :aria-label="ru ? 'Каталог расширений' : 'Extension catalog'"
      >
        <p>
          {{
            ru
              ? 'Только чтение выбранного слоя. Установка в этом профиле.'
              : 'Read selected layer only. Installed in this profile.'
          }}
        </p>
        <p v-if="failed" role="alert">
          {{ ru ? 'Проверьте каталог и хранилище' : 'Check catalog and local storage' }}
        </p>
        <p v-if="!items.length && !failed">
          {{ ru ? 'Расширения отключены' : 'Extensions disabled' }}
        </p>
        <div v-for="item in items" :key="item.id" class="my-2 grid gap-1">
          <strong>{{ item.name }} {{ item.revision ? 'v' + item.revision : '' }}</strong>
          <small class="break-words">{{ widgetFields(item.manifest) }}</small>
          <template v-if="names.has(item.id)">
            <button @click="manifest = item.manifest">
              {{ ru ? 'Применить' : 'Use' }} {{ item.name }}
            </button>
            <button @click="change(item.id, false)">
              {{ ru ? 'Удалить' : 'Remove' }} {{ item.name }}
            </button>
          </template>
          <button v-else @click="change(item.id, true)">
            {{ ru ? 'Установить' : 'Install' }} {{ item.name }}
          </button>
        </div>
      </section>
      <section v-if="cloud && restricted" class="grid gap-2">
        <p v-if="failed" role="alert">
          {{
            ru
              ? 'Проверьте каталог и публикацию версии в команде'
              : 'Check the catalog and workspace publication'
          }}
        </p>
        <p v-if="!items.length || !signer">
          {{ ru ? 'Нет разрешённых подписанных версий' : 'No approved signed versions' }}
        </p>
        <template v-if="signer">
          <div v-for="item in items" :key="item.id" class="grid gap-1">
            <strong>{{ item.name }} · {{ item.id }}@{{ item.revision }}</strong>
            <small>{{ widgetFields(item.manifest) }}</small>
            <button type="button" v-if="policy?.manage" @click="useApproved(item, 'publish')">
              {{ ru ? 'Опубликовать в команде' : 'Publish to workspace' }}
            </button>
            <button type="button" v-if="policy?.manage" @click="useApproved(item, 'withdraw')">
              {{ ru ? 'Отозвать у команды' : 'Withdraw from workspace' }}
            </button>
            <button type="button" @click="useApproved(item, 'install')">
              {{ ru ? 'Установить и запустить' : 'Install and run' }}
            </button>
          </div>
        </template>
      </section>
      <TeamTemplates
        v-if="!restricted"
        kind="inspector"
        :content="approved"
        :ru="ru"
        @load="installTeam"
      />
      <button v-if="active" @click="remove">
        {{ ru ? 'Удалить командный инспектор' : 'Remove team inspector' }}
      </button>
      <p v-if="revoked" role="status">
        {{ ru ? 'Версия инспектора недоступна' : 'Inspector version unavailable' }}
      </p>
      <CustomInspector
        v-if="!restricted && !cloud"
        :ru="ru"
        :manifest="approved"
        @apply="manifest = $event"
        @remove="
          (value) => {
            if (value === approved) manifest = ''
          }
        "
      />
      <GeneratePlan
        v-if="!restricted && !cloud"
        kind="widget"
        :ru="ru"
        :example="dimensions"
        :validate="parseWidget"
        @apply="manifest = $event"
      />
      <p>
        {{
          ru
            ? 'Укажите поля выбранного слоя. Код не выполняется.'
            : 'Select properties of this layer. Scripts are disabled.'
        }}
      </p>
      <textarea
        v-model="manifest"
        :readonly="restricted || !!active || (!!cloud && !policy?.manage)"
        aria-label="JSON"
        class="w-full bg-transparent font-mono"
        rows="5"
        maxlength="2048"
      />
      <template v-if="report">
        <div v-for="row in report.fields" :key="row.key" class="flex justify-between">
          <span>{{ row.key }}</span
          ><span>{{ row.value ?? '—' }}</span>
        </div>
        <button v-if="canPin" @click="pin">
          {{ ru ? 'Перейти в дизайн и добавить чек-лист' : 'Add checklist in Design' }}
        </button>
        <button @click="save">{{ ru ? 'Скачать снимок для IDE' : 'Download IDE snapshot' }}</button>
      </template>
      <p v-else-if="cloud && !active">
        {{
          ru
            ? 'Выберите опубликованный инспектор команды.'
            : 'Install a published team inspector to run it.'
        }}
      </p>
      <p v-else role="alert">
        {{ ru ? 'Проверьте поля, версию и права.' : 'Check fields, version and permission.' }}
      </p>
      <button v-if="!restricted && !cloud" @click="manifest = dimensions">
        {{ ru ? 'Сбросить поля' : 'Reset fields' }}
      </button>
    </template>
  </details>
</template>
