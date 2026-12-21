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
