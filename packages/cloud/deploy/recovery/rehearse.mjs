import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
// In-memory transfer only. Does not open the file as a document or contact any service.
import { open } from 'node:fs/promises'

import { restore } from './recovery.mjs'
const file = await open(process.argv[2], 'r')
try {
  const total = (await file.stat()).size
  if (total < 2099 * 2099 || total > 2 * 1024 * 1024 * 1024)
    throw new Error('Expected a file between 5 MB and 2 GiB')
  const expected = 2099,
    block = Math.floor(total / expected)
  const read = async (offset, size) => {
    const buf = Buffer.alloc(size)
    let pos = 0
    while (pos < size) {
      const { bytesRead } = await file.read(buf, pos, size - pos, offset + pos)
      if (!bytesRead) throw new Error('Unexpected end of source')
      pos += bytesRead
    }
    return buf
  }
  const index = []
  for (let i = 0; i < expected; i++) {
    const bytes = await read(i * block, i === expected - 1 ? total - i * block : block)
    index.push([i, createHash('sha256').update(bytes).digest('base64'), bytes.length].join('|'))
  }
  const store = new Map()
  const settings = {
    manifest: index.join('\n'),
    total,
    expected,
    read,
    fetchCopy: async (key) => store.get(key),
    put: async (key, data, sum, condition) => {
      assert.equal(condition.IfNoneMatch, '*')
      assert.ok(!store.has(key))
      store.set(key, Buffer.from(data))
    }
  }
  await assert.rejects(
    restore({
      ...settings,
      progress: (n) => {
        if (n === 1024) throw new Error('Outage')
      }
    }),
    /Outage/
  )
  const audit = await restore({ ...settings, auditOnly: true })
  assert.equal(audit.missing, 1075)
  const resumed = await restore(settings)
  assert.equal(resumed.verified, 2099)
  assert.equal(resumed.uploaded, 1075)
  const check = await restore({ ...settings, auditOnly: true })
  assert.equal(check.missing, 0)
  process.stdout.write(JSON.stringify({ audit, resumed, check }) + '\n')
} finally {
  await file.close()
}
