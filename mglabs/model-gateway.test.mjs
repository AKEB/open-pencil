import { Database } from 'bun:sqlite'
import { test, expect } from 'bun:test'
import { createHash } from 'node:crypto'

import { modelGateway } from './model-gateway.mjs'
test('182 | laptop and browser share a budget, retries, revoked keys and blocked media do not run the model', async () => {
  const db = new Database(':memory:')
  const users = ['a', 'b', 'c'].map((key) => ({
    keyHash: createHash('sha256').update(key).digest('hex'),
    employee: key === 'c' ? 'owner' : 'editor'
  }))
  let calls = 0
  const settings = { users, daily: 2, model: 'qwen3:latest', media: false }
  const gateway = modelGateway(db, settings, async (url, init) => {
    expect(url).toBe('http://127.0.0.1:11434/v1/chat/completions')
    expect(init.headers.authorization).toBeUndefined()
    calls++
    return new Response('{}')
  })
  async function submit(key, id, content = 'Brief') {
    const r = await gateway(
      new Request('http://localhost/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Idempotency-Key': id },
        body: JSON.stringify({ model: settings.model, messages: [{ role: 'user', content }] })
      })
    )
    return r.status
  }
  expect(await submit('x', '1')).toBe(401)
  expect(await submit('a', '1', [{ type: 'image_url' }])).toBe(403)
  expect(await submit('a', '1', 'data:image/png,hidden')).toBe(403)
  for (const name of ['file_id', 'input_file', 'video_url', 'attachments', 'images']) {
    const request = new Request('http://localhost/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer a' },
      body: JSON.stringify({
        model: settings.model,
        messages: [{ role: 'user', content: 'Text', metadata: { [name]: 'attachment' } }]
      })
    })
    expect((await gateway(request)).status).toBe(403)
  }
  expect((await Promise.all([submit('a', '1'), submit('b', '1')])).sort()).toEqual([200, 409])
  expect(await submit('b', '1', 'changed')).toBe(422)
  expect(await submit('b', '2', [{ type: 'text', text: 'Brief' }])).toBe(200)
  expect(await submit('a', '3')).toBe(429)
  expect(await submit('c', '1')).toBe(200)
  const usage = async (key) =>
    (
      await gateway(
        new Request('http://localhost/v1/usage', { headers: { Authorization: 'Bearer ' + key } })
      )
    ).json()
  expect(await usage('a')).toMatchObject({ admitted: 2, remaining: 0 })
  expect(await usage('c')).toMatchObject({ admitted: 1, remaining: 1 })
  expect(calls).toBe(3)
  db.close()
})
