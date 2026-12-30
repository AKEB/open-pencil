import 'fake-indexeddb/auto'
import { afterEach, expect, test, vi } from 'bun:test'

import { until } from '@vueuse/core'

import { answerClosePrompt, closePrompt } from '@/app/document/close/prompt'
import {
  createMemoryLocalCanvasStore,
  getLocalCanvasStore,
  resetLocalCanvasStoreForTests
} from '@/app/storage/local-store'
import * as sync from '@/app/storage/sync/engine'
import { closeTab, createTab, getTabById } from '@/app/tabs'

import { useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'

useAutomationHandlerGlobals()

function dirtyCloudTab() {
  resetLocalCanvasStoreForTests(createMemoryLocalCanvasStore())
  vi.spyOn(sync, 'enqueuePutCanvas').mockImplementation(async (input) => input)
  const tab = createTab()
  tab.store.setStorageDocumentSource(
    {
      providerId: 'openpencil-cloud',
      profileId: 'server',
      containerId: 'team',
      documentId: 'demo'
    },
    'Demo'
  )
  tab.store.createShape('RECTANGLE', 10, 10, 100, 100)
  return tab
}

afterEach(() => {
  resetLocalCanvasStoreForTests()
})

test('closing before the autosave delay queues the changed canvas', async () => {
  const tab = dirtyCloudTab()
  await closeTab(tab.id)
  expect(getTabById(tab.id)).toBeUndefined()
  expect(closePrompt.value).toBeNull()
  expect(await getLocalCanvasStore().getMeta('demo')).toMatchObject({
    syncStatus: 'pending',
    containerId: 'team'
  })
})

test('an edit made during the final save keeps the tab open', async () => {
  const tab = dirtyCloudTab()
  vi.spyOn(sync, 'enqueuePutCanvas').mockImplementationOnce(async (input) => {
    tab.store.markDocumentChanged()
    return input
  })
  await closeTab(tab.id)
  expect(getTabById(tab.id)).toBeDefined()
  expect(tab.store.hasUnsavedChanges()).toBe(true)
  await closeTab(tab.id, 'discard')
})

test('closing with autosave disabled leaves the decision to the user', async () => {
  const tab = dirtyCloudTab()
  tab.store.state.autosaveEnabled = false
  const closing = closeTab(tab.id)
  await until(closePrompt).not.toBeNull({ timeout: 1000, throwOnTimeout: true })
  answerClosePrompt('cancel')
  await closing
  expect(getTabById(tab.id)).toBeDefined()
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
  await closeTab(tab.id, 'discard')
})

test('a failed local write prompts and cancel preserves the edits', async () => {
  const tab = dirtyCloudTab()
  vi.spyOn(getLocalCanvasStore(), 'writeCanvas').mockRejectedValueOnce(new Error('Storage full'))
  const closing = closeTab(tab.id)
  await until(closePrompt).not.toBeNull({ timeout: 1000, throwOnTimeout: true })
  answerClosePrompt('cancel')
  await closing
  expect(getTabById(tab.id)?.store.hasUnsavedChanges()).toBe(true)
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
  await closeTab(tab.id, 'discard')
})
