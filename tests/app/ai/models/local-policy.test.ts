import { expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'

import { localFetch, reserve, usage } from '@/app/ai/models/local-policy'
test('private design stays on this computer, rejected attachments cost nothing and quota resets at midnight UTC', async () => {
  let raw: string | null = null,
    sent = 0
  const storage = {
    getItem: () => raw,
    setItem: (_: string, value: string) => {
      raw = value
    }
  }
  const day = '2026-11-29'
  const charge = async () => reserve(storage, 1, new Date(day))
  const send = async (_input: RequestInfo | URL, options?: RequestInit) => {
    expect(options?.redirect).toBe('error')
    sent++
    return new Response()
  }
  expect(() => localFetch('https://example.com', send, charge)).toThrow()
  const base = 'http://127.0.0.1:11434/v1',
    endpoint = base + '/chat/completions'
  const call = localFetch(base, send, charge)
  const options = { method: 'POST', body: '{"input":"private brief"}' }
  await expect(call('https://example.com', options)).rejects.toThrow()
  await expect(call(endpoint, { ...options, body: '{"type":"image_url"}' })).rejects.toThrow()
  await call(endpoint, options)
  await expect(call(endpoint, options)).rejects.toThrow()
  expect(sent).toBe(1)
  expect(expectDefined(raw)).not.toContain('private')
  expect(usage(storage, day).total).toBe(1)
  expect(usage(storage, '2026-11-30').total).toBe(0)
})

test('a local-only author can discuss an image by name, but attached files and an already cancelled draft consume no budget', async () => {
  const base = 'http://localhost:8000/v1'
  let spent = 0
  const call = localFetch(
    base,
    async () => new Response(),
    async () => {
      spent++
    }
  )
  const post = (input: unknown, signal?: AbortSignal) =>
    call(base + '/responses', { method: 'POST', body: JSON.stringify({ input }), signal })
  for (const part of [
    { file_id: 'attachment' },
    { image_url: 'https://example.org/cover' },
    { type: 'input_video', video_url: 'blob:example' },
    { file_data: 'data:text/plain;base64,QQ==' }
  ]) {
    await expect(post([{ role: 'user', content: [part] }])).rejects.toThrow()
  }
  await expect(post('draft', AbortSignal.abort())).rejects.toThrow()
  expect(spent).toBe(0)
  await post([{ role: 'user', content: [{ type: 'input_text', text: 'image' }] }])
  expect(spent).toBe(1)
})

test('182 | cancellation during accounting never forwards the brief, and the gateway receives the retry identity', async () => {
  const controller = new AbortController()
  const base = 'http://127.0.0.1:11435/v1'
  const sent: (string | null)[] = []
  const call = localFetch(
    base,
    async (_, init) => {
      sent.push(new Headers(init?.headers).get('Idempotency-Key'))
      return new Response()
    },
    async () => controller.abort()
  )
  const request = { method: 'POST', body: '{}', headers: { 'Idempotency-Key': 'previous' } }
  await expect(
    call(base + '/chat/completions', { ...request, signal: controller.signal })
  ).rejects.toThrow()
  await call(base + '/chat/completions', request)
  expect(sent).toEqual(['previous'])
})
