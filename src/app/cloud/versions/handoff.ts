import * as v from 'valibot'

import { downloadCloudDocument } from '@open-pencil/cloud/client'

import { cloudServerFetch } from '@/app/cloud/sessions/connection'
import type { Slide } from '@/app/editor/handoff/presentation'
import type { EditorStore } from '@/app/editor/session'
import { storageFetch } from '@/app/integrations/storage/s3/fetch'

import { isCloudBinding } from '../documents/status'
import { uploadCloudDocument } from '../rooms/live'
import { cloudShareTarget } from '../sharing/document'
import { versionListRevision, versionsChanged } from './history'

/** Only signed-in document history supplies the remote baseline. Never use local plugin data as proof. */
export function cloudHandoff(store: EditorStore) {
  const binding = store.getStorageBinding()
  if (!binding || !isCloudBinding(binding)) return null
  const initial = cloudShareTarget(binding)
  function target() {
    const current = store.getStorageBinding()
    const remote = current && cloudShareTarget(current)
    if (
      !initial ||
      !remote ||
      remote.accountId !== initial.accountId ||
      remote.documentId !== initial.documentId ||
      remote.server.id !== initial.server.id
    )
      throw Error('Cloud session changed')
    return remote
  }
  return {
    async publish(slides: Slide[] | null) {
      const { discovery, server, documentId } = target()
      const endpoint = discovery.apiURL + '/presentations/'
      const response = await cloudServerFetch(server.id)(endpoint + 'manage/' + documentId, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(slides)
      })
      if (!response.ok) throw Error()
      const { token } = v.parse(
        v.object({ token: v.nullable(v.pipe(v.string(), v.uuid())) }),
        await response.json()
      )
      target()
      return token ? endpoint + token + '/0' : ''
    },
    revision: () => versionListRevision(store),
    async read(layerId: string) {
      const { client, documentId } = target()
      const baseline = await client.getDocumentBaseline(documentId, layerId)
      target()
      return baseline
    },
    async list(before?: string) {
      const { client, documentId } = target()
      const result = await client.listDocumentVersions(documentId, { before })
      target()
      return result
    },
    async change(
      layerId: string,
      expectedToken: string | null,
      clear: boolean,
      signal: AbortSignal,
      verify: (bytes: Uint8Array) => Promise<void>
    ) {
      target()
      const scene = store.state.sceneVersion
      if (!clear && !(await uploadCloudDocument(store))) throw Error('Upload failed')
      const { client, documentId } = target()
      const latest = clear ? null : await client.getDocument(documentId)
      if (latest) await verify(await downloadCloudDocument(latest, storageFetch, { signal }))
      const revisionId = latest?.revisionId ?? null
      signal.throwIfAborted()
      if (scene !== store.state.sceneVersion || store.state.hostRestrictions.readOnly)
        throw Error('Document changed')
      target()
      const result = await client.setDocumentBaseline(documentId, {
        layerId,
        expectedToken,
        revisionId
      })
      target()
      versionsChanged(store)
      return result
    },
    async open(id: string, signal: AbortSignal) {
      const { client, documentId } = target()
      const { document, version } = await client.getDocumentVersion(documentId, id)
      signal.throwIfAborted()
      target()
      const bytes = await downloadCloudDocument(document, storageFetch, { signal })

      signal.throwIfAborted()
      target()
      return { bytes, version }
    }
  }
}
