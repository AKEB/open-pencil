import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test, vi } from 'bun:test'

import { addCloudServer, removeCloudServer, showCloudServerOnHome } from '@/app/cloud/servers/store'
import { cloudConnections, forgetCloudConnection } from '@/app/cloud/sessions/connection'
import * as home from '@/app/home/location'
import {
  createMemoryLocalCanvasStore,
  getLocalCanvasStore,
  resetLocalCanvasStoreForTests
} from '@/app/storage/local-store'
import * as sync from '@/app/storage/sync/engine'
import { createHomeTab, getActiveStore, tabCount } from '@/app/tabs'

import { request, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { cloudDiscoveryFixture } from '#tests/helpers/cloud/discovery'

useAutomationHandlerGlobals()
const agent = { session: 'workspace-session', kind: 'mcp' }
const workspace = {
  id: 'chosen',
  name: 'Design',
  slug: 'design',
  role: 'editor',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
} as const
let serverId: string
beforeEach(async () => {
  createHomeTab()
  resetLocalCanvasStoreForTests(createMemoryLocalCanvasStore())
  vi.spyOn(sync, 'enqueuePutCanvas').mockImplementation(async (input) => input)
  const server = await addCloudServer({
    kind: 'self-hosted',
    url: 'https://automation.example.com'
  })
  serverId = server.id
  showCloudServerOnHome(serverId)
  cloudConnections.value = {
    ...cloudConnections.value,
    [serverId]: {
      state: 'signed-in',
      account: null,
      failure: null,
      discovery: { ...cloudDiscoveryFixture(server.url), community: { workspaceId: 'gallery' } },
      workspaces: [
        { ...workspace, id: 'another' },
        { ...workspace, id: 'gallery' },
        workspace,
        { ...workspace, id: 'readonly', role: 'viewer' }
      ]
    }
  }
  home.homeLocation.value = { kind: 'workspace', id: 'chosen' }
})
afterEach(async () => {
  await request('agent_session_closed', { session: agent.session })
  home.homeLocation.value = { kind: 'recent' }
  forgetCloudConnection(serverId)
  removeCloudServer(serverId)
  resetLocalCanvasStoreForTests()
})

test('MCP binds the new tab to the selected workspace and queues the first revision', async () => {
  const response = await request('create_document', { agent })
  expect(response.result).toEqual({ created: true, storage: 'workspace', workspace_id: 'chosen' })
  const store = getActiveStore()
  const binding = store.getStorageBinding()
  expect(binding).toMatchObject({
    profileId: serverId,
    containerId: 'chosen',
    providerId: 'openpencil-cloud'
  })
  if (!binding) throw new Error('Missing storage binding')
  expect(store.state.autosaveEnabled).toBe(true)
  expect(store.hasWritableSource()).toBe(true)
  expect(await getLocalCanvasStore().getMeta(binding.documentId)).toMatchObject({
    syncStatus: 'pending',
    containerId: 'chosen'
  })
  expect(sync.enqueuePutCanvas).toHaveBeenCalledWith(
    expect.objectContaining({ canvasId: binding.documentId, revision: 1 })
  )
  home.homeLocation.value = { kind: 'workspace', id: 'another' }
  const autosaved = Promise.withResolvers<undefined>()
  vi.spyOn(sync, 'enqueuePutCanvas').mockImplementationOnce(async (input) => {
    autosaved.resolve(undefined)
    return input
  })
  store.createShape('RECTANGLE', 0, 0, 10, 10)
  await autosaved.promise
  expect(sync.enqueuePutCanvas).toHaveBeenCalledWith(
    expect.objectContaining({ canvasId: binding.documentId, revision: 2 })
  )
  expect(store.getStorageBinding()).toEqual(binding)
}, 10000)

test('an explicit workspace overrides Home, but inaccessible workspaces create no tab', async () => {
  await request('create_document', { use_home_workspace: true, workspace_id: 'another' })
  expect(getActiveStore().getStorageBinding()?.containerId).toBe('another')
  const before = tabCount()
  for (const workspace_id of ['readonly', 'missing', 'gallery']) {
    await expect(request('create_document', { agent, workspace_id })).rejects.toThrow('writable')
  }
  expect(tabCount()).toBe(before)
})

test('CLI stays local, and MCP reports an unsaved tab when no workspace is selected', async () => {
  expect((await request('create_document')).result).toEqual({ created: true })
  home.homeLocation.value = { kind: 'recent' }
  expect((await request('create_document', { agent })).result).toEqual({
    created: true,
    storage: 'unsaved'
  })
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
})

test('uses the default workspace only when Home displays it as the current location', async () => {
  home.homeLocation.value = { kind: 'recent' }
  vi.spyOn(home, 'homeDefaultsToWorkspace').mockReturnValue(true)
  const created = await request('create_document', { use_home_workspace: true })
  expect(created.result).toMatchObject({ storage: 'workspace', workspace_id: 'another' })
  expect(getActiveStore().getStorageBinding()?.containerId).toBe('another')
})

test('a failed first save does not report success or leave a blank tab', async () => {
  vi.spyOn(getLocalCanvasStore(), 'writeCanvas').mockRejectedValueOnce(new Error('No space'))
  const before = tabCount()
  await expect(request('create_document', { agent })).rejects.toThrow('Could not save')
  expect(tabCount()).toBe(before)
  expect(sync.enqueuePutCanvas).not.toHaveBeenCalled()
})
