import { sameStorageLocation, type StorageDocument } from '@/app/integrations/storage'
import type { LocalCanvasMeta, LocalCanvasStore } from '@/app/storage/local-store'
import { getOutbox } from '@/app/storage/sync/outbox'
import { setPendingSyncCount, setSyncUI } from '@/app/storage/sync/status'
import { isParkedJob, MAX_SYNC_ATTEMPTS } from '@/app/storage/sync/types'

// A workspace can refresh repeatedly, including while the previous request is in flight.
const attempted = new Set<string>()

/** Recover exhausted Cloud HTTP 500 deletes once per session after an authenticated listing. */
export async function retryParkedDeletes(
  store: LocalCanvasStore,
  local: LocalCanvasMeta[],
  remote: StorageDocument[],
  retry: (id: string, revision: string, requestedAt: string) => Promise<void>
): Promise<StorageDocument[]> {
  const failed = local.filter(
    (m) =>
      m.providerId === 'openpencil-cloud' &&
      m.profileId &&
      m.containerId &&
      m.tombstoned &&
      m.syncStatus === 'error' &&
      m.lastSyncError === 'OpenPencil Cloud request failed with HTTP 500' &&
      m.remoteRevision
  )
  if (!failed.length) return remote
  const outbox = getOutbox()
  const jobs = await outbox.list()
  const removed = new Set<string>()
  for (const meta of failed) {
    const job = jobs.find((j) => j.canvasId === meta.id && j.type === 'deleteCanvas')
    if (!job || !isParkedJob(job) || job.attempts < MAX_SYNC_ATTEMPTS || attempted.has(job.id))
      continue
    const listed = remote.find((d) => d.id === meta.id)
    if (
      !meta.remoteRevision ||
      listed?.revision !== meta.remoteRevision ||
      !(Date.parse(listed.updatedAt) < job.createdAt) ||
      Date.parse(meta.updatedAt) > job.createdAt
    )
      continue
    attempted.add(job.id)
    const current = await store.getMeta(meta.id)
    if (
      !current?.tombstoned ||
      current.syncStatus !== 'error' ||
      current.revision !== meta.revision ||
      current.updatedAt !== meta.updatedAt ||
      current.remoteRevision !== meta.remoteRevision ||
      !sameStorageLocation(meta, current)
    )
      continue
    try {
      await retry(meta.id, meta.remoteRevision, new Date(job.createdAt).toISOString())
    } catch {
      // Keep the job parked on a conflict, another account, an older server or a network failure.
      continue
    }
    await outbox.remove(job.id)
    removed.add(meta.id)
  }
  if (!removed.size) return remote
  const pending = await outbox.list()
  setPendingSyncCount(pending.length)
  if (!pending.length) setSyncUI('idle')
  // Normal reconciliation purges the unchanged local tombstone, as on another device.
  return remote.filter((doc) => !removed.has(doc.id))
}
