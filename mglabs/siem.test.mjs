import { expect, test } from 'bun:test'

import { deliver } from './siem.mjs'

test('after losing acknowledgement the SOC receives the revocation once and no private metadata', async () => {
  let cursor = 0,
    outage = true
  const received = new Map()
  const log = ['link.issued', 'link.revoked', 'directory.synchronized'].map((action, i) => ({
    id: 'e' + i,
    deliveryOrder: i + 1,
    action,
    metadata: { payload: 'private' }
  }))
  const run = () =>
    deliver(
      cursor,
      (n) => ({ items: log.slice(n), next: '3', more: false }),
      (event, key) => {
        received.set(key, event)
        if (outage && key === 'e1') throw new Error('unavailable')
      },
      (n) => {
        cursor = n
      }
    )
  await expect(run()).rejects.toThrow('unavailable')
  expect(cursor).toBe(1)
  outage = false
  await run()
  expect(cursor).toBe(3)
  expect(received.size).toBe(3)
  expect(JSON.stringify([...received.values()])).not.toContain('private')
})
test('an audit gap cannot advance the receiver checkpoint', async () => {
  let cursor = 0
  await expect(
    deliver(
      0,
      () => ({ items: [{ id: 'lost', action: 'edit', deliveryOrder: 2 }], next: '2', more: false }),
      () => {
        throw new Error('Unexpected delivery')
      },
      (n) => {
        cursor = n
      }
    )
  ).rejects.toThrow()
  expect(cursor).toBe(0)
})
