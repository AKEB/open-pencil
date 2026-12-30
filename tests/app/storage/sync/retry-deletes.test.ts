import { afterEach, expect, test } from 'bun:test'

import { createMemoryLocalCanvasStore } from '@/app/storage/local-store'
import { reconcileStorageDocuments } from '@/app/storage/reconcile'
import { createMemoryOutbox, resetOutboxForTests } from '@/app/storage/sync/outbox'
import { retryParkedDeletes } from '@/app/storage/sync/retry-deletes'
import { PARKED_ATTEMPT_AT } from '@/app/storage/sync/types'

afterEach(() => resetOutboxForTests())

async function setup() {
  const store = createMemoryLocalCanvasStore()
  const queue = createMemoryOutbox()
  resetOutboxForTests(queue)
  const doc = { id: 'doc', name: 'Demo', revision: 'rev', updatedAt: '2026-01-01T00:00:00Z' }
  await store.writeCanvas({
    id: doc.id,
    name: doc.name,
    providerId: 'openpencil-cloud',
    profileId: 'server',
    containerId: 'space',
    remoteRevision: doc.revision,
    figBytes: new Uint8Array([1])
  })
  await store.tombstone(doc.id)
  await store.updateMeta(doc.id, {
    syncStatus: 'error',
    lastSyncError: 'OpenPencil Cloud request failed with HTTP 500'
  })
  const job = await queue.enqueue({
    type: 'deleteCanvas',
    canvasId: doc.id,
    revision: 0,
    attempts: 8,
    nextAttemptAt: PARKED_ATTEMPT_AT
  })
  const local = await store.listMetas(true)
  return { store, queue, job, local, doc }
}

test('refresh replays a parked deletion once and reconciles only the confirmed file', async () => {
  const { store, queue, job, local, doc } = await setup()
  const other = await queue.enqueue({ type: 'putCanvas', canvasId: 'other', revision: 1 })
  const calls: string[][] = []
  const run = () =>
    retryParkedDeletes(store, local, [doc], async (...args) => {
      calls.push(args)
    })
  const [remote] = await Promise.all([run(), run()])
  expect(calls).toEqual([[doc.id, doc.revision, new Date(job.createdAt).toISOString()]])
  expect(await queue.list()).toEqual([other])
  expect(reconcileStorageDocuments(local, remote, new Set()).localIdsToPurge).toEqual([doc.id])
})

test('skips changed, restored and missing files and keeps a refused retry parked', async () => {
  const { store, queue, job, local, doc } = await setup()
  let calls = 0
  const run = (docs: (typeof doc)[]) =>
    retryParkedDeletes(store, local, docs, async () => {
      calls++
      throw new Error('conflict')
    })
  await run([])
  await run([{ ...doc, revision: 'new' }])
  await run([{ ...doc, updatedAt: new Date(job.createdAt + 1000).toISOString() }])
  expect(calls).toBe(0)
  await run([doc])
  await run([doc])
  expect(calls).toBe(1)
  expect(await queue.list()).toEqual([job])
})
