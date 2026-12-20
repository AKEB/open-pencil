import type { RoomSession } from '@/app/collab/session'
import { field } from '@/app/editor/handoff/plugin-field'

import { cloudServerFetch } from '../sessions/connection'
import { cloudShareTarget } from '../sharing/document'

// Coalesce typing and dragging before the room autosaves.
const EDIT_BATCH_MS = 400
export function reportLayers(session: RoomSession) {
  const { store, roomId } = session
  const binding = store.getStorageBinding()
  const initial = binding && cloudShareTarget(binding)
  if (
    !initial?.accountId ||
    !session.onLocalLayer ||
    !roomId.startsWith('cloud:' + initial.documentId + ':')
  )
    return () => undefined
  const pending = new Set<string>()
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    const layers = [...pending]
    pending.clear()
    const current = store.getStorageBinding()
    const target = current && cloudShareTarget(current)
    if (
      !target ||
      target.server.id !== initial.server.id ||
      target.accountId !== initial.accountId ||
      target.documentId !== initial.documentId
    )
      return
    // Optional evidence only. Never block collaboration or saving on telemetry.
    void cloudServerFetch(target.server.id)(
      target.discovery.apiURL + '/v1/documents/' + target.documentId + '/layer-touches',
      {
        method: 'POST',
        signal: controller.signal,
        redirect: 'error',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room: roomId, layers })
      }
    ).catch(() => undefined)
  }
  const unsubscribe = session.onLocalLayer((id) => {
    const node = store.graph.getNode(id)
    if (!node || node.internalOnly || pending.size >= 100) return
    const key = field(node, 'anchor') ?? id
    if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(key)) return
    pending.add(key)
    timer ??= setTimeout(flush, EDIT_BATCH_MS)
  })
  return () => {
    unsubscribe()
    clearTimeout(timer)
    controller.abort()
  }
}
