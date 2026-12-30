import { CLOUD_STORAGE_PROVIDER_ID } from '@/app/cloud/sessions/token'
import {
  activeStorageProviderID,
  createStorageAdapter,
  isStorageConfigured,
  sameStorageLocation,
  storageLocationOf
} from '@/app/integrations/storage'
import type { StorageDocument, StorageLocation } from '@/app/integrations/storage'
import {
  getLocalCanvasStore,
  type LocalCanvasMeta,
  type LocalCanvasStore
} from '@/app/storage/local-store'
import { reconcileStorageDocuments } from '@/app/storage/reconcile'
import { documentsWithQueuedSaves } from '@/app/storage/sync'
import { retryParkedDeletes } from '@/app/storage/sync/retry-deletes'
import { onStorageWorkspaceEvent } from '@/app/storage/workspace/events'

export type StorageWorkspaceSnapshot = {
  documents: StorageDocument[]
  configured: boolean
}

/**
 * Removes this device's copies that reconciliation found deleted, each only if it is as it was when
 * read: listing the provider takes a while, and an edit saved meanwhile makes it unsent work again.
 */
export async function purgeUnchangedCopies(
  store: LocalCanvasStore,
  read: LocalCanvasMeta[],
  ids: string[]
): Promise<void> {
  const before = new Map(read.map((metadata) => [metadata.id, metadata]))
  for (const id of ids) {
    const unchangedFrom = before.get(id)
    if (unchangedFrom) await store.remove(id, { unchangedFrom })
  }
}

/** The configured storage bucket, the location home lists when no other is chosen. */
export function activeStorageLocation(): StorageLocation {
  return { providerId: activeStorageProviderID.value }
}

/**
 * Lists one storage location for home: the provider's documents merged with this device's
 * copies, so unsent work shows while the provider is unreachable or not configured.
 */
export function createStorageWorkspaceSource(
  onSnapshot: (snapshot: StorageWorkspaceSnapshot) => void,
  location: () => StorageLocation = activeStorageLocation
) {
  let previewListing: { location: StorageLocation; pending: Set<string> } | undefined
  const isCurrent = (requested: StorageLocation) => sameStorageLocation(requested, location())
  const isHere = (metadata: StorageLocation, requested: StorageLocation) =>
    sameStorageLocation(storageLocationOf(metadata), requested)

  return {
    subscribe(listener: () => void): () => void {
      return onStorageWorkspaceEvent((event) => {
        if (isCurrent(event)) listener()
      })
    },

    async refresh(): Promise<StorageDocument[] | null> {
      const requested = location()
      const configured = await isStorageConfigured(requested.providerId)
      const localStore = getLocalCanvasStore()
      const local = (await localStore.listMetas(true)).filter((metadata) =>
        isHere(metadata, requested)
      )
      const localDocuments = local
        .filter((metadata) => !metadata.tombstoned)
        .map((metadata) => ({
          id: metadata.id,
          name: metadata.name,
          updatedAt: metadata.updatedAt,
          metadataAuthoritative: true,
          revision: metadata.remoteRevision ?? null
        }))
      if (!configured) {
        if (!isCurrent(requested)) return null
        onSnapshot({ documents: localDocuments, configured })
        return localDocuments
      }

      let remote: StorageDocument[]
      try {
        const adapter = createStorageAdapter(requested)
        remote = await adapter.listDocuments()
        if (isCurrent(requested) && adapter.retryDeleteDocument) {
          remote = await retryParkedDeletes(localStore, local, remote, adapter.retryDeleteDocument)
        }
      } catch (error) {
        // Out of reach or signed out: this device's copies still show, beside the error.
        if (isCurrent(requested)) onSnapshot({ documents: localDocuments, configured })
        throw error
      }
      const reconciliation = reconcileStorageDocuments(
        local,
        remote,
        await documentsWithQueuedSaves()
      )
      await purgeUnchangedCopies(localStore, local, reconciliation.localIdsToPurge)
      for (const document of reconciliation.remoteDocumentsToSeed) {
        await localStore.upsertIndexMeta({
          id: document.id,
          ...storageLocationOf(requested),
          name: document.name,
          updatedAt: document.updatedAt,
          syncStatus: 'synced',
          lastSyncedAt: document.updatedAt,
          lastSyncError: null,
          remoteRevision: document.revision ?? null
        })
      }
      if (!isCurrent(requested)) return null
      if (requested.providerId === CLOUD_STORAGE_PROVIDER_ID) {
        previewListing = {
          location: requested,
          pending: new Set(
            reconciliation.documents.filter((doc) => !doc.revision).map((doc) => doc.id)
          )
        }
      }
      onSnapshot({ documents: reconciliation.documents, configured })
      return reconciliation.documents
    },

    async loadPreview(id: string): Promise<Uint8Array | null> {
      const requested = location()
      const localStore = getLocalCanvasStore()
      const local = await localStore.readThumb(id)
      if (local?.byteLength) return local
      // Cloud lists new documents before their first upload commits. The next listing
      // retries previews once the revision is readable. Recents have no listing.
      if (requested.providerId === CLOUD_STORAGE_PROVIDER_ID) {
        if (previewListing && sameStorageLocation(previewListing.location, requested)) {
          if (previewListing.pending.has(id)) return null
        } else {
          const meta = await localStore.getMeta(id)
          if (meta && isHere(meta, requested) && !meta.remoteRevision) return null
        }
      }
      const adapter = createStorageAdapter(requested)
      if (!adapter.getThumbnail) return null
      const remote = await adapter.getThumbnail(id)
      if (!remote?.byteLength) return null
      if (isCurrent(requested)) await localStore.writeThumb(id, remote)
      return remote
    }
  }
}
