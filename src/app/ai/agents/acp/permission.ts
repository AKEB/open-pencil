import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '@agentclientprotocol/sdk/unstable'
import { computed, shallowRef } from 'vue'

import { ACP_PERMISSION_TIMEOUT_MS, AGENT_INPUT_NOTIFY_DELAY_MS } from '@/constants'

export interface PendingPermission {
  request: RequestPermissionRequest
  resolve: (response: RequestPermissionResponse) => void
  timer: ReturnType<typeof setTimeout>
  /** Calls `onUnanswered` if the request is still waiting by then. */
  notice: ReturnType<typeof setTimeout> | null
}

export const permissionQueue = shallowRef<PendingPermission[]>([])
export const currentPermission = computed(() => permissionQueue.value[0] ?? null)

// Dismissal must never select an allow option or create a persistent rule.
function decline(request: RequestPermissionRequest): RequestPermissionResponse {
  const reject = request.options.find((o) => o.kind === 'reject_once')
  return reject
    ? { outcome: { outcome: 'selected', optionId: reject.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

function removeEntry(entry: PendingPermission) {
  clearTimeout(entry.timer)
  if (entry.notice) clearTimeout(entry.notice)
  permissionQueue.value = permissionQueue.value.filter((e) => e !== entry)
}

/**
 * Queues the request for the permission dialog. One left unanswered for a few seconds calls
 * `onUnanswered`, which notifies the person, as one answered at once needs no notification; it is
 * rejected once it times out. Aborting `signal`, as stopping the turn that asked does, takes it
 * off the dialog and answers it cancelled, as ACP asks of a client once a turn is cancelled.
 */
export function requestPermissionFromUser(
  params: RequestPermissionRequest,
  onUnanswered?: () => void,
  signal?: AbortSignal
): Promise<RequestPermissionResponse> {
  if (
    signal?.aborted ||
    !params.options.length ||
    params.options.some((o) => !o.optionId.trim()) ||
    new Set(params.options.map((o) => o.optionId)).size !== params.options.length
  )
    return Promise.resolve({ outcome: { outcome: 'cancelled' } })
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      removeEntry(entry)
      resolve(decline(params))
    }, ACP_PERMISSION_TIMEOUT_MS)
    const notice = onUnanswered
      ? setTimeout(() => {
          entry.notice = null
          onUnanswered()
        }, AGENT_INPUT_NOTIFY_DELAY_MS)
      : null

    const entry: PendingPermission = { request: params, resolve, timer, notice }
    permissionQueue.value = [...permissionQueue.value, entry]
    signal?.addEventListener(
      'abort',
      () => {
        if (!permissionQueue.value.includes(entry)) return
        removeEntry(entry)
        resolve({ outcome: { outcome: 'cancelled' } })
      },
      { once: true }
    )
  })
}

export function respondToPermission(
  optionId: string,
  shown: PendingPermission | null = currentPermission.value
) {
  const entry = permissionQueue.value.at(0)
  if (!entry || entry !== shown || !entry.request.options.some((o) => o.optionId === optionId))
    return
  removeEntry(entry)
  entry.resolve({ outcome: { outcome: 'selected', optionId } })
}

export function rejectCurrentPermission(shown: PendingPermission | null = currentPermission.value) {
  const entry = permissionQueue.value.at(0)
  if (!entry || entry !== shown) return
  removeEntry(entry)
  entry.resolve(decline(entry.request))
}
