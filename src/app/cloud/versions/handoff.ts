import * as v from 'valibot'

import { downloadCloudDocument } from '@open-pencil/cloud/client'

import { cloudServerFetch } from '@/app/cloud/sessions/connection'
import type { Slide } from '@/app/editor/handoff/presentation'
import type { EditorStore } from '@/app/editor/session'
import { storageFetch } from '@/app/integrations/storage/s3/fetch'
import { waitForFirstUpload } from '@/app/storage/sync/follow'

import { isCloudBinding } from '../documents/status'
import { uploadCloudDocument } from '../rooms/live'
import { cloudShareTarget } from '../sharing/document'
import { versionListRevision, versionsChanged } from './history'
import { postPresentation } from './publish'

// Three missed polling intervals stop the local loop when access cannot be verified.
const MUSIC_TIMEOUT_MS = 6000
// Finish before the next inspector permission poll.
const INSPECTOR_TIMEOUT_MS = 5000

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
      throw new Error('Cloud session changed')
    return remote
  }
  return {
    async photoAccess() {
      const { client, documentId } = target()
      const access = await client.getDocumentAccess(documentId)
      target()
      return access
    },
    async inspector(
      command?:
        | { audience: string }
        | { revision: string; action: 'install' | 'remove' | 'error' | 'run' }
    ) {
      const { discovery, server, documentId } = target()
      await waitForFirstUpload(documentId)
      target()
      const event = command && 'action' in command
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL +
          '/v1/documents/' +
          documentId +
          '/templates/inspector/' +
          (event ? 'events' : 'policy'),
        {
          method: command ? 'POST' : 'GET',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(INSPECTOR_TIMEOUT_MS),
          headers: command ? { 'content-type': 'application/json' } : undefined,
          body: command ? JSON.stringify(command) : undefined
        }
      )
      if (!response.ok) throw new Error('Inspector unavailable')
      target()
      if (command) return undefined
      return v.parse(
        v.strictObject({
          installed: v.optional(v.array(v.pipe(v.string(), v.uuid())), []),
          allowed: v.boolean(),
          manage: v.boolean(),
          audience: v.picklist(['all', 'editors', 'admins', 'none'])
        }),
        await response.json()
      )
    },
    async inspectorReport() {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/templates/inspector/events',
        { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(INSPECTOR_TIMEOUT_MS) }
      )
      if (!response.ok) throw new Error('Inspector statistics unavailable')
      const data = v.parse(
        v.strictObject({
          items: v.array(
            v.strictObject({
              revision: v.pipe(v.string(), v.uuid()),
              install: v.number(),
              remove: v.number(),
              run: v.number(),
              error: v.number()
            })
          )
        }),
        await response.json()
      )
      target()
      return data.items
    },
    async briefEditors(change?: { grant: string; expected: boolean; enabled: boolean }) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/requirements/editors',
        {
          method: change ? 'POST' : 'GET',
          redirect: 'error',
          cache: 'no-store',
          headers: change ? { 'content-type': 'application/json' } : undefined,
          body: change ? JSON.stringify(change) : undefined
        }
      )
      if (!response.ok) throw new Error('Brief delegation changed')
      const data = v.parse(
        v.object({
          grants: v.array(
            v.object({
              id: v.pipe(v.string(), v.uuid()),
              userId: v.string(),
              briefEditor: v.boolean()
            })
          )
        }),
        await response.json()
      )
      target()
      return data.grants
    },
    async requirements(
      layer: string,
      change?: { base: string | null; design: string; text: string },
      discussion = false
    ) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL +
          '/v1/documents/' +
          documentId +
          (discussion ? '/requirements/discussion?layer=' : '/requirements?layer=') +
          encodeURIComponent(layer),
        {
          method: change ? 'POST' : 'GET',
          redirect: 'error',
          cache: 'no-store',
          headers: change ? { 'content-type': 'application/json' } : undefined,
          body: change ? JSON.stringify(change) : undefined
        }
      )
      if (!response.ok && response.status !== 409) throw new Error('Brief unavailable')
      const uuidSchema = v.pipe(v.string(), v.uuid())
      const data = v.parse(
        v.object({
          design: v.nullable(uuidSchema),
          canWrite: v.optional(v.boolean()),
          canManage: v.optional(v.boolean(), false),
          history: v.pipe(
            v.array(
              v.object({
                id: uuidSchema,
                design: uuidSchema,
                text: v.pipe(v.string(), v.maxLength(4000)),
                createdAt: v.pipe(v.string(), v.isoTimestamp())
              })
            ),
            v.maxLength(20)
          )
        }),
        await response.json()
      )
      target()
      return { ...data, conflict: response.status === 409 }
    },
    async baselineHistory(layer: string, signal: AbortSignal) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL +
          '/v1/documents/' +
          documentId +
          '/handoff-events?layer=' +
          encodeURIComponent(layer),
        { signal, cache: 'no-store', redirect: 'error' }
      )
      if (!response.ok) throw new Error('History unavailable')
      const data = v.parse(
        v.object({
          version: v.literal(1),
          layer: v.literal(layer),
          edits: v.optional(
            v.pipe(
              v.array(
                v.object({
                  layerId: v.string(),
                  author: v.string(),
                  createdAt: v.pipe(v.string(), v.isoTimestamp())
                })
              ),
              v.maxLength(2000)
            ),
            []
          ),
          latestSave: v.nullish(
            v.object({
              revisionId: v.pipe(v.string(), v.uuid()),
              author: v.nullable(v.string()),
              createdAt: v.pipe(v.string(), v.isoTimestamp())
            })
          ),
          events: v.pipe(
            v.array(
              v.object({
                id: v.string(),
                createdAt: v.pipe(v.string(), v.isoTimestamp()),
                author: v.nullable(v.string()),
                revisionId: v.nullable(v.string())
              })
            ),
            v.maxLength(20)
          )
        }),
        await response.json()
      )
      target()
      return data
    },
    async campaignProof(
      body: { revision: string; title: string; photo: string; width: number },
      signal: AbortSignal
    ) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/campaign-proof',
        {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        }
      )
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/svg+xml'))
        throw new Error('Invalid campaign')
      const bytes = new Uint8Array(await response.arrayBuffer())
      target()
      return bytes
    },
    async templates(
      kind: string,
      change?: { name: string; content: string | null; revision: string | null }
    ) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/templates/' + encodeURIComponent(kind),
        {
          method: change ? 'POST' : 'GET',
          redirect: 'error',
          cache: 'no-store',
          headers: change ? { 'content-type': 'application/json' } : undefined,
          body: change ? JSON.stringify(change) : undefined
        }
      )
      if (!response.ok) throw new Error('Team templates unavailable')
      const result = v.parse(
        v.strictObject({
          manage: v.boolean(),
          items: v.pipe(
            v.array(
              v.strictObject({
                name: v.pipe(v.string(), v.maxLength(60)),
                revision: v.pipe(v.string(), v.uuid()),
                content: v.pipe(v.string(), v.maxLength(64000))
              })
            ),
            v.maxLength(50)
          )
        }),
        await response.json()
      )
      target()
      return result
    },
    async music(command?: Record<string, unknown>) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/music',
        {
          method: command ? 'POST' : 'GET',
          cache: 'no-store',
          redirect: 'error',
          headers: command ? { 'content-type': 'application/json' } : undefined,
          body: command ? JSON.stringify(command) : undefined,
          signal: AbortSignal.timeout(MUSIC_TIMEOUT_MS)
        }
      )
      if (!response.ok) throw new Error('Music unavailable')
      const data = v.parse(
        v.strictObject({
          manage: v.boolean(),
          revision: v.nullable(v.pipe(v.string(), v.uuid())),
          running: v.boolean(),
          track: v.nullable(v.picklist(['grove', 'rain'])),
          positionMs: v.pipe(v.number(), v.minValue(0), v.maxValue(7200000))
        }),
        await response.json()
      )
      target()
      return data
    },
    async timer(command?: Record<string, unknown>) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/timer',
        command
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(command)
            }
          : { method: 'GET', cache: 'no-store' }
      )
      if (!response.ok) throw new Error('Timer unavailable')
      return v.parse(
        v.strictObject({
          manage: v.boolean(),
          revision: v.nullable(v.pipe(v.string(), v.uuid())),
          remaining: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(7200)),
          running: v.boolean()
        }),
        await response.json()
      )
    },
    async poll(command?: Record<string, unknown>) {
      const { discovery, server, documentId } = target()
      const response = await cloudServerFetch(server.id)(
        discovery.apiURL + '/v1/documents/' + documentId + '/poll',
        command
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(command)
            }
          : { method: 'GET', cache: 'no-store' }
      )
      if (!response.ok) throw new Error('Poll unavailable')
      const data = v.parse(
        v.object({
          manage: v.boolean(),
          mayStop: v.optional(v.boolean()),
          control: v.optional(v.string()),
          delegated: v.optional(v.boolean()),
          history: v.optional(
            v.pipe(
              v.array(
                v.object({
                  id: v.pipe(v.string(), v.uuid()),
                  question: v.string(),
                  choices: v.array(v.string()),
                  totals: v.array(v.number()),
                  endedAt: v.pipe(v.string(), v.isoTimestamp())
                })
              ),
              v.maxLength(20)
            )
          ),
          poll: v.nullable(
            v.object({
              id: v.string(),
              question: v.string(),
              choices: v.array(v.string()),
              mine: v.array(v.number()),
              quota: v.number(),
              remaining: v.number(),
              totals: v.array(v.number())
            })
          )
        }),
        await response.json()
      )
      target()
      return data
    },
    async publish(slides: Slide[] | null, signal?: AbortSignal, hours = 24) {
      const { discovery, server, documentId } = target()
      const endpoint = discovery.apiURL + '/presentations/'
      const post = (body: string) =>
        cloudServerFetch(server.id)(endpoint + 'manage/' + documentId, {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json' },
          body
        })
      const payload = JSON.stringify(slides && hours !== 24 ? { hours, screens: slides } : slides)
      const response = await postPresentation(
        payload,
        (body) => {
          target()
          return post(body)
        },
        signal
      )
      if (!response.ok) throw new Error('Unable to complete handoff operation')
      const { token } = v.parse(
        v.object({ token: v.nullable(v.pipe(v.string(), v.uuid())) }),
        await response.json()
      )
      target()
      return token ? endpoint + token + '/play' : ''
    },
    async currentPresentation() {
      const { discovery, server, documentId } = target()
      const endpoint = discovery.apiURL + '/presentations/'
      const response = await cloudServerFetch(server.id)(
        endpoint + 'manage/' + documentId + '/current',
        { method: 'GET', cache: 'no-store' }
      )
      if (!response.ok) throw new Error('Presentation unavailable')
      const current = v.parse(
        v.nullable(
          v.object({
            token: v.pipe(v.string(), v.uuid()),
            expires: v.pipe(v.string(), v.isoTimestamp()),
            guestId: v.nullable(v.string())
          })
        ),
        await response.json()
      )
      target()
      return (
        current && {
          link: endpoint + current.token + '/play',
          expires: current.expires,
          guestId: current.guestId
        }
      )
    },
    async revokePresentation(link: string) {
      const { discovery, server, documentId } = target()
      const endpoint = discovery.apiURL + '/presentations/'
      const token = v.parse(v.pipe(v.string(), v.uuid()), new URL(link).pathname.split('/').at(-2))
      if (link !== endpoint + token + '/play') throw new Error('Invalid presentation link')
      const response = await cloudServerFetch(server.id)(
        endpoint + 'manage/' + documentId + '/revoke',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token })
        }
      )
      if (!response.ok) throw new Error('Presentation changed')
      target()
    },
    async setGuest(
      link: string,
      guestId: string | null,
      password?: string,
      previousGuestIds?: string[]
    ) {
      const { discovery, server, documentId } = target()
      const endpoint = discovery.apiURL + '/presentations/'
      const token = v.parse(v.pipe(v.string(), v.uuid()), new URL(link).pathname.split('/').at(-2))
      if (link !== endpoint + token + '/play') throw new Error('Invalid presentation link')
      const response = await cloudServerFetch(server.id)(
        endpoint + 'manage/' + documentId + '/guest',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            token,
            guestId: guestId?.includes(',') ? guestId.split(',') : guestId,
            password,
            previousGuestIds
          })
        }
      )
      if (!response.ok) throw new Error('Cannot update presentation access')
      target()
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
      if (!clear && !(await uploadCloudDocument(store))) throw new Error('Upload failed')
      const { client, documentId } = target()
      const latest = clear ? null : await client.getDocument(documentId)
      if (latest)
        await verify(
          await downloadCloudDocument(latest, storageFetch, {
            signal,
            refresh: () => client.getDocument(documentId)
          })
        )
      const revisionId = latest?.revisionId ?? null
      signal.throwIfAborted()
      if (scene !== store.state.sceneVersion || store.state.hostRestrictions.readOnly)
        throw new Error('Document changed')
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
    async mergeHead(expectedRevisionId?: string) {
      const { client, documentId } = target()
      const access = await client.getDocumentAccess(documentId)
      target()
      if (access.permission !== 'edit' || store.state.hostRestrictions.readOnly)
        throw new Error('Edit access required')
      const head = await client.getDocument(documentId)
      target()
      if (!head.revisionId) throw new Error('Save the document first')
      if (expectedRevisionId) {
        const checkpoint = await client.saveDocumentVersion(documentId, {
          expectedRevisionId,
          name: 'Before geometry merge',
          description: ''
        })
        target()
        if (checkpoint.revisionId !== expectedRevisionId) throw new Error('Cloud revision changed')
        versionsChanged(store)
      }
      return head.revisionId
    },
    async currentFile(revision: string, signal: AbortSignal) {
      const { client, documentId } = target()
      async function verified() {
        const current = await client.getDocument(documentId)
        target()
        signal.throwIfAborted()
        if (current.revisionId !== revision) throw new Error('Revision changed')
        return current
      }
      const bytes = await downloadCloudDocument(await verified(), storageFetch, {
        signal,
        refresh: verified
      })
      await verified()
      return bytes
    },
    async open(id: string, signal: AbortSignal) {
      const { client, documentId } = target()
      const { document, version } = await client.getDocumentVersion(documentId, id)
      signal.throwIfAborted()
      target()
      const bytes = await downloadCloudDocument(document, storageFetch, {
        signal,
        refresh: async () => (await client.getDocumentVersion(documentId, id)).document
      })

      signal.throwIfAborted()
      target()
      return { bytes, version }
    }
  }
}
