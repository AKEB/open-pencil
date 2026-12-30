import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test, vi } from 'bun:test'

import * as dialogs from '@tauri-apps/plugin-dialog'
import * as fs from '@tauri-apps/plugin-fs'

import * as fig from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

import * as cloud from '@/app/cloud/integration'
import * as pages from '@/app/document/io/fig-pages/picker'
import { homeLocation } from '@/app/home/location'
import { importFileDialog, importWorkspaceFile } from '@/app/shell/menu/files'
import { toast } from '@/app/shell/ui'
import {
  createMemoryLocalCanvasStore,
  getLocalCanvasStore,
  resetLocalCanvasStoreForTests
} from '@/app/storage/local-store'
import * as sync from '@/app/storage/sync/engine'
import { closeTab, createHomeTab, getActiveStore, getTabsSnapshot } from '@/app/tabs'
import * as env from '@/app/tauri/env'

import { settle, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'

useAutomationHandlerGlobals()
const destination = {
  providerId: 'openpencil-cloud',
  profileId: 'server',
  containerId: 'team'
} as const
let previousTabs: Set<string>
beforeEach(() => {
  previousTabs = new Set(getTabsSnapshot().map((tab) => tab.id))
  createHomeTab()
  homeLocation.value = { kind: 'workspace', id: 'team' }
  resetLocalCanvasStoreForTests(createMemoryLocalCanvasStore())
  vi.spyOn(sync, 'enqueuePutCanvas').mockImplementation(async (input) => input)
  vi.spyOn(pages, 'pickFigPages').mockResolvedValue('all')
  vi.spyOn(fig, 'readFigFile').mockImplementation(async () => new SceneGraph())
})

afterEach(async () => {
  for (const tab of getTabsSnapshot()) {
    if (tab.kind === 'document' && !previousTabs.has(tab.id)) await closeTab(tab.id, 'discard')
  }
  toast.toasts.value = []
  homeLocation.value = { kind: 'recent' }
  resetLocalCanvasStoreForTests()
})

test('desktop imports separate copies into the selected workspace without attaching source paths', async () => {
  vi.spyOn(env, 'isTauri').mockReturnValue(true)
  const resolve = vi.spyOn(cloud, 'cloudWorkspaceForCreation').mockResolvedValue(destination)
  vi.spyOn(dialogs, 'open').mockResolvedValue(['/a/Design.fig', '/b/Design.fig'])
  vi.spyOn(fs, 'readFile').mockResolvedValue(new Uint8Array())
  await settle(importFileDialog())
  expect(resolve).toHaveBeenCalledWith('team')
  const ids = new Set<string>()
  for (const tab of getTabsSnapshot().filter(
    (tab) => tab.kind === 'document' && !previousTabs.has(tab.id)
  )) {
    const binding = tab.store.getStorageBinding()
    if (!binding) throw new Error('Expected a stored document')
    expect(binding).toMatchObject(destination)
    expect(tab.store.state.autosaveEnabled).toBe(true)
    expect(tab.store.getSourceIdentity()).toEqual({ handle: null, path: null })
    expect(await getLocalCanvasStore().getMeta(binding.documentId)).toMatchObject({
      name: 'Design',
      syncStatus: 'pending'
    })
    ids.add(binding.documentId)
  }
  expect(ids.size).toBe(2)
  expect(sync.enqueuePutCanvas).toHaveBeenCalledTimes(2)
})

test('a failed workspace write leaves an editable unsaved copy', async () => {
  vi.spyOn(getLocalCanvasStore(), 'writeCanvas').mockRejectedValueOnce(new Error('full'))
  await settle(importWorkspaceFile(new File([], 'Copy.fig'), destination))
  const store = getActiveStore()
  expect(store.hasUnsavedChanges()).toBe(true)
  expect(store.getStorageBinding()).toBeNull()
  expect(toast.toasts.value.some((t) => t.variant === 'error')).toBe(true)
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
})

test('an unavailable workspace never falls back to a different one', async () => {
  vi.spyOn(cloud, 'cloudWorkspaceForCreation').mockRejectedValue(new Error('viewer'))
  const picker = vi.spyOn(dialogs, 'open')
  await importFileDialog()
  expect(picker).not.toHaveBeenCalled()
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
  expect(toast.toasts.value.some((t) => t.variant === 'default')).toBe(true)
})

test('desktop imports the chosen subset and skips a cancelled file without reading either full path', async () => {
  vi.spyOn(env, 'isTauri').mockReturnValue(true)
  vi.spyOn(cloud, 'cloudWorkspaceForCreation').mockResolvedValue(destination)
  vi.spyOn(dialogs, 'open').mockResolvedValue(['/a/First.fig', '/b/Second.fig'])
  const read = vi.spyOn(fs, 'readFile').mockRejectedValue(new Error('Unexpected full read'))
  const subset = new File([new Uint8Array([1])], 'Second.fig')
  vi.spyOn(pages, 'pickFigPages').mockResolvedValueOnce(null).mockResolvedValueOnce(subset)
  await settle(importFileDialog())
  expect(read).not.toHaveBeenCalled()
  expect(fig.readFigFile).toHaveBeenCalledWith(subset, expect.anything())
  expect(sync.enqueuePutCanvas).toHaveBeenCalledTimes(1)
  expect(getActiveStore().getSourceIdentity()).toEqual({ handle: null, path: null })
})
