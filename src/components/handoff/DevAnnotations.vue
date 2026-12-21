<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { handoffProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useComments } from '@/app/comments/use'
import { useEditorStore } from '@/app/editor/active-store'
import { categories, liveProperties, notes, type Note } from '@/app/editor/handoff/annotations'
import { focusNodesOnTheirPage } from '@/app/editor/selection/focus'

import DiscussionReview from './DiscussionReview.vue'

const { id, ru } = defineProps<{ ru: boolean; id?: string }>()
const store = useEditorStore()
const comments = useComments()
const threads = computed(() => comments.threads.value.filter((t) => !t.deleted && t.nodeId === id))
const canWrite = computed(() => handoffProfile(store.state).annotate)
const groups = computed(() => {
  void store.state.sceneVersion
  return categories(store.graph)
})
const filter = ref('')
const page = ref(false)
const discussion = ref('')
const editing = ref('')
const draft = ref<Note>({ text: '', category: '', pins: [] })
const categoryId = ref('')
const name = ref('')
const color = ref('#168568')
const properties = useSceneComputed(() => {
  const node = id && store.graph.getNode(id)
  return node ? liveProperties(store.graph, node) : new Map<string, string>()
})
const current = useSceneComputed(() => {
  const node = id && store.graph.getNode(id)
  return node ? notes(node) : new Map<string, Note>()
})
const effective = (id: string) => (groups.value.has(id) ? id : '')
const rows = computed(() => {
  void store.state.sceneVersion
  const items = []
  for (const node of page.value
    ? store.graph.getAllNodes()
    : [id ? store.graph.getNode(id) : null]) {
    if (!node) continue
    for (const [key, note] of notes(node)) {
      if (page.value && store.graph.pageOf(node.id) !== store.state.currentPageId) continue
      const category = effective(note.category)
      if (filter.value && filter.value !== (category || '-')) continue
      items.push({ id: node.id, name: node.name, key, note, group: groups.value.get(category) })
    }
  }
  return items
})
function edit(key = '', note: Note = { text: '', category: '', pins: [] }) {
  editing.value = key
  draft.value = { text: note.text, category: effective(note.category), pins: [...note.pins] }
}
function save() {
  if (
    !id ||
    !canWrite.value ||
    !editing.value ||
    (!draft.value.text.trim() && !draft.value.pins.length)
  )
    return
  if (editing.value !== 'new' && !current.value.has(editing.value)) return
  const noteId = editing.value === 'new' ? crypto.randomUUID() : editing.value.slice(5)
  const category = effective(draft.value.category)
  store.writeHandoff([
    {
      id,
      key: `note:${noteId}`,
      value: JSON.stringify({
        ...draft.value,
        offset: current.value.get(editing.value)?.offset,
        category,
        text: draft.value.text.trim()
      })
    }
  ])
  filter.value = ''
  edit()
}
function remove(key: string) {
  if (!id || !canWrite.value || !key.startsWith('note:')) return
  store.writeHandoff([{ id, key: `note:${key.slice(5)}`, value: null }])
  if (editing.value === key) edit()
}
function setCategory(remove = false) {
  if (!canWrite.value || (!remove && !name.value.trim())) return
  const id = categoryId.value || crypto.randomUUID()
  store.writeHandoff([
    {
      id: store.graph.rootId,
      key: `category:${id}`,
      value: remove ? null : JSON.stringify({ name: name.value.trim(), color: color.value })
    }
  ])
  if (!remove && editing.value) draft.value.category = id
  categoryId.value = ''
  name.value = ''
}
watch(categoryId, (id) => {
  const group = groups.value.get(id)
  name.value = group?.name ?? ''
  color.value = group?.color ?? '#168568'
})
watch(groups, (list) => {
  if (!list.has(categoryId.value)) categoryId.value = ''
  if (filter.value !== '-' && !list.has(filter.value)) filter.value = ''
  if (!list.has(draft.value.category)) draft.value.category = ''
})
watch(
  () => id,
  () => {
    edit()
    discussion.value = ''
  }
)
function post() {
  if (id && comments.addLayerThread(id, discussion.value)) discussion.value = ''
}
</script>
<template>
  <section
    class="wrap-anywhere [&_:is(button,select,textarea,input:not([type]))]:min-w-0 [&_:is(button,select,textarea,input:not([type]))]:rounded-md [&_:is(button,select,textarea,input:not([type]))]:border [&_:is(button,select,textarea,input:not([type]))]:border-border [&_:is(button,select,textarea,input:not([type]))]:bg-panel [&_:is(button,select,textarea,input:not([type]))]:px-1.5 [&_:is(button,select,textarea,input:not([type]))]:py-1 [&_:is(select,textarea,input:not([type]))]:w-full [&_button:hover]:bg-current/10 [&_button:disabled]:opacity-50 grid shrink-0 grid-cols-1 gap-2 border-b border-border p-3"
    data-test-id="dev-notes"
  >
    <div class="flex items-center justify-between">
      <strong>{{ ru ? 'Аннотации' : 'Annotations' }} · {{ rows.length }}</strong>
      <button
        v-if="id && canWrite"
        data-test-id="note-new"
        @click="edit('new', { text: '', category: filter, pins: [] })"
      >
        ＋ {{ ru ? 'Добавить' : 'Add' }}
      </button>
    </div>
    <div class="flex items-center gap-2">
      <select
        v-model="filter"
        data-test-id="note-filter"
        :aria-label="ru ? 'Фильтр категорий' : 'Filter categories'"
      >
        <option value="">{{ ru ? 'Все категории' : 'All categories' }}</option>
        <option value="-">{{ ru ? 'Без категории' : 'Uncategorized' }}</option>
        <option v-for="[key, group] in groups" :key="key" :value="key">{{ group.name }}</option>
      </select>
      <label class="flex shrink-0 gap-1"
        ><input v-model="page" type="checkbox" />{{ ru ? 'Вся страница' : 'Whole page' }}</label
      >
    </div>
    <details v-if="canWrite">
      <summary class="cursor-pointer text-muted" data-test-id="note-groups">
        {{ ru ? 'Категории документа' : 'Document categories' }}
      </summary>
      <div class="mt-2 grid grid-cols-1 gap-1">
        <select
          v-model="categoryId"
          data-test-id="category-select"
          :aria-label="ru ? 'Категория' : 'Category'"
        >
          <option value="">{{ ru ? 'Новая категория' : 'New category' }}</option>
          <option v-for="[key, group] in groups" :key="key" :value="key">{{ group.name }}</option>
        </select>
        <div class="flex items-center gap-1">
          <input
            v-model="color"
            type="color"
            :aria-label="ru ? 'Цвет' : 'Color'"
            class="w-7 shrink-0"
          /><input
            v-model="name"
            maxlength="80"
            data-test-id="category-name"
            :placeholder="ru ? 'Название' : 'Name'"
          />
          <button data-test-id="category-save" :disabled="!name.trim()" @click="setCategory()">
            {{ categoryId ? (ru ? 'Сохранить' : 'Save') : ru ? 'Создать' : 'Create' }}
          </button>
        </div>
        <button v-if="categoryId" data-test-id="category-delete" @click="setCategory(true)">
          {{ ru ? 'Удалить категорию, оставить заметки' : 'Delete category, keep notes' }}
        </button>
      </div>
    </details>
    <div v-if="id && editing && canWrite" class="grid grid-cols-1 gap-2">
      <textarea
        v-model="draft.text"
        data-test-id="note-text"
        rows="3"
        maxlength="4000"
        :placeholder="ru ? 'Указания для разработки' : 'Implementation notes'"
      />
      <select
        v-model="draft.category"
        data-test-id="note-category"
        :aria-label="ru ? 'Категория заметки' : 'Note category'"
      >
        <option value="">{{ ru ? 'Без категории' : 'Uncategorized' }}</option>
        <option v-for="[key, group] in groups" :key="key" :value="key">{{ group.name }}</option>
      </select>
      <select
        data-test-id="note-pin"
        :disabled="draft.pins.length >= 32"
        :aria-label="ru ? 'Закрепить свойство' : 'Pin property'"
        @change="
          (e) => {
            const el = e.target as HTMLSelectElement
            if (el.value) draft.pins.push(el.value)
            el.value = ''
          }
        "
      >
        <option value="">{{ ru ? '＋ Закрепить свойство' : '＋ Pin property' }}</option>
        <option
          v-for="[key, value] in properties"
          :key="key"
          :value="key"
          :disabled="draft.pins.includes(key)"
        >
          {{ key }} · {{ value }}
        </option>
      </select>
      <button v-for="(key, index) in draft.pins" :key="key" @click="draft.pins.splice(index, 1)">
        {{ key }} ×
      </button>
      <div class="flex gap-2">
        <button
          data-test-id="note-save"
          :disabled="
            (!draft.text.trim() && !draft.pins.length) ||
            (editing !== 'new' && !current.has(editing))
          "
          @click="save"
        >
          {{ ru ? 'Сохранить' : 'Save' }}</button
        ><button @click="edit()">{{ ru ? 'Отмена' : 'Cancel' }}</button>
      </div>
    </div>
    <div v-if="rows.length" class="grid max-h-64 grid-cols-1 gap-3 overflow-y-auto">
      <article
        v-for="row in rows"
        :key="row.id + '-' + row.key"
        data-test-id="note-card"
        class="grid grid-cols-1 gap-1 border-s-2 ps-2"
        :style="{ borderColor: row.group?.color }"
      >
        <button
          v-if="row.id !== id"
          class="truncate text-start"
          @click="focusNodesOnTheirPage(store, [row.id])"
        >
          {{ row.name }} ↗
        </button>
        <span class="text-muted">{{
          row.key.startsWith('fig:')
            ? 'Figma · ' +
              (row.note.category ? row.note.category + ' · ' : '') +
              (ru ? 'Только чтение' : 'Read only')
            : (row.group?.name ?? (ru ? 'Без категории' : 'Uncategorized'))
        }}</span>
        <p class="whitespace-pre-wrap">{{ row.note.text }}</p>
        <template v-if="row.id === id">
          <div v-for="pin in row.note.pins" :key="pin" class="font-mono">
            {{ pin.slice(pin.indexOf('/') + 1) }} ·
            {{ properties.get(pin) ?? (ru ? 'Свойство недоступно' : 'Property unavailable') }}
          </div>
          <div v-if="canWrite && row.key.startsWith('note:')" class="flex gap-1">
            <button data-test-id="note-edit" @click="edit(row.key, row.note)">
              {{ ru ? 'Изменить' : 'Edit' }}</button
            ><button data-test-id="note-delete" @click="remove(row.key)">
              {{ ru ? 'Удалить' : 'Delete' }}
            </button>
          </div>
        </template>
      </article>
    </div>
    <details v-if="id" :key="id">
      <summary class="cursor-pointer" data-test-id="note-comments">
        {{ ru ? 'Обсуждение слоя' : 'Layer discussion' }} · {{ threads.length }}
      </summary>
      <div class="mt-2 grid grid-cols-1 gap-2">
        <button
          v-for="thread in threads"
          :key="thread.id"
          class="text-start"
          data-test-id="note-thread"
          @click="comments.focusThread(thread.id)"
        >
          {{ thread.resolved ? '✓ ' : '' }}{{ thread.author }} · {{ thread.text }} ({{
            thread.replies.filter((reply) => !reply.deleted).length
          }})
        </button>
        <DiscussionReview
          v-if="id"
          :ru="ru"
          :layer="id"
          :threads="threads"
          @focus="comments.focusThread"
        />
        <template v-if="comments.canComment.value">
          <textarea
            v-model="discussion"
            rows="2"
            data-test-id="note-comment"
            :placeholder="ru ? 'Комментарий разработчику' : 'Comment for developers'"
          />
          <button :disabled="!discussion.trim()" data-test-id="note-post" @click="post">
            {{ ru ? 'Добавить комментарий' : 'Add comment' }}
          </button></template
        >
      </div>
    </details>
  </section>
</template>
