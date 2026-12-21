import { usageStorage } from '@/app/cache'
import type { FetchFunction } from '@/app/http/types'
export function localUsage() {
  return usage(usageStorage)
}
const env = import.meta.env
export const localOnly = env.VITE_MGLABS_AI_LOCAL_ONLY === 'on'
const limit = Number(env.VITE_MGLABS_AI_DAILY_REQUESTS ?? 50)
const key = 'mglabs:local-model:requests:v1'
const denied = 'This build allows only local OpenAI-compatible models.'
export function checkProvider(provider: string) {
  if (localOnly && provider !== 'openai-compatible') throw new Error(denied)
}

export function usage(
  storage: Pick<Storage, 'getItem'>,
  day = new Date().toISOString().slice(0, 10)
) {
  const raw = storage.getItem(key)
  const records: unknown = raw ? JSON.parse(raw) : []
  if (
    !Array.isArray(records) ||
    !records.every((t) => typeof t === 'string' && new Date(t).toISOString() === t)
  )
    throw new Error('Invalid usage history')
  const requests = records.filter((t: string) => t.startsWith(day))
  return { day, requests, total: requests.length, limit }
}

export function reserve(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  maximum: number,
  now = new Date()
) {
  const { requests } = usage(storage, now.toISOString().slice(0, 10))
  if (
    !Number.isSafeInteger(maximum) ||
    maximum < 0 ||
    maximum > 10000 ||
    requests.length >= maximum
  )
    throw new Error('Local model daily request limit reached')
  storage.setItem(key, JSON.stringify([...requests, now.toISOString()]))
}

// Discriminate an attachment from ordinary user text such as "image".
function rejectAttachments(name: string, value: unknown) {
  const fileKey =
    /^(?:file_id|file_data|file_url|image_url|audio_url|video_url|input_audio|input_image|input_video|input_file|attachments)$/i.test(
      name
    )
  if (fileKey && value != null && !(Array.isArray(value) && value.length === 0))
    throw new Error('Model attachments disabled')
  if (typeof value === 'string') {
    const part = name === 'type' && /^(?:input_)?(?:image|audio|file|video)(?:_url)?$/i.test(value)
    if (
      part ||
      /data:(?:image|audio|video|application)\//i.test(value) ||
      /data:[^,\s]*;base64,/i.test(value)
    )
      throw new Error('Model attachments disabled')
  }
  return value
}

export function localFetch(
  base: string,
  send: FetchFunction,
  charge: () => Promise<void>,
  allowMedia = false
): FetchFunction {
  const url = new URL(base)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(denied)
  const root = url.href.replace(/\/$/, '')
  return async (input, init) => {
    const target = input instanceof Request ? input.url : String(input)
    if (
      ![root + '/chat/completions', root + '/responses'].includes(target) ||
      init?.method?.toUpperCase() !== 'POST' ||
      typeof init.body !== 'string'
    )
      throw new Error(denied)
    init.signal?.throwIfAborted()
    if (!allowMedia) JSON.parse(init.body, rejectAttachments)
    await charge()
    return send(target, { ...init, redirect: 'error', credentials: 'omit' })
  }
}
export function policyFetch(base: string, send: FetchFunction | undefined) {
  if (!localOnly) return send
  return localFetch(
    base,
    send ?? globalThis.fetch.bind(globalThis),
    chargeLocalRequest,
    env.VITE_MGLABS_AI_ALLOW_MEDIA === 'on'
  )
}

export async function chargeLocalRequest() {
  if (!('locks' in navigator)) throw new Error('A secure context is required for budget accounting')
  await navigator.locks.request(key, () => reserve(usageStorage, limit))
}
