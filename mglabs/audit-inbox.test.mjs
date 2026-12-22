import { test, expect } from 'bun:test'
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { archiveEvent } from './audit-inbox.mjs'
test('151 | concurrent deliveries after a lost acknowledgment keep one revocation across restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit151-'))
  try {
    const event = {
      id: 'revocation1',
      deliveryOrder: 1,
      action: 'link.revoked',
      metadata: { password: 'secret' }
    }
    const results = await Promise.all([archiveEvent(dir, event), archiveEvent(dir, event)])
    expect(results.sort()).toEqual(['duplicate', 'stored'])
    expect(await archiveEvent(dir, event)).toBe('duplicate')
    await expect(archiveEvent(dir, { ...event, action: 'link.granted' })).rejects.toThrow(
      'Conflict'
    )
    expect(await readdir(dir)).toHaveLength(1)
    expect(await readFile(join(dir, 'revocation1.json'), 'utf8')).not.toContain('secret')
    await expect(archiveEvent(dir, { ...event, id: '../user' })).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

import { deliver, verifyReceipt } from './siem.mjs'
test('171 | an acknowledgment for a different revocation never advances the checkpoint', async () => {
  const ids = []
  const revoke = { id: 'one', deliveryOrder: 1, action: 'guest.revoked' }
  const send = (items, receipt) =>
    deliver(
      0,
      () => ({ items, next: String(items.length), more: false }),
      (_, id) =>
        verifyReceipt(
          new Response(null, { headers: receipt ? { 'Idempotency-Key': receipt } : {} }),
          id,
          true
        ),
      (n) => ids.push(n)
    )
  await expect(send([revoke, { ...revoke, deliveryOrder: 2 }], 'one')).rejects.toThrow()
  await expect(send([revoke], 'two')).rejects.toThrow()
  await expect(send([revoke])).rejects.toThrow()
  expect(ids).toEqual([])
  await send([revoke], 'one')
  expect(ids).toEqual([1])
})
