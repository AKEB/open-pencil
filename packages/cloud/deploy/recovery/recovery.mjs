import { createHash } from 'node:crypto'

function verify(data, item) {
  if (data?.length !== item.size || createHash('sha256').update(data).digest('base64') !== item.sum)
    throw new Error('Data mismatch at object ' + item.number)
}

async function inventory(listKeys, expected, complete) {
  if (!listKeys) return
  const found = new Set()
  for await (const key of listKeys()) {
    if (!expected.has(key) || found.has(key))
      throw new Error('Unexpected object in recovery bucket')
    found.add(key)
  }
  if (complete && found.size !== expected.size) throw new Error('Incomplete recovery bucket')
}

// Preflight the entire backup, then work on one object at a time to bound memory.
export async function restore({
  manifest,
  total,
  expected,
  read,
  fetchCopy,
  listKeys,
  put,
  auditOnly = false,
  progress = () => undefined,
  journal = () => undefined
}) {
  const seen = new Set()
  let bytes = 0,
    uploaded = 0,
    verified = 0
  const rows = manifest
    .trimEnd()
    .split(/\r?\n/)
    .map((line, index) => {
      const fields = line.split('|')
      const [key, sum, length] = fields
      const size = Number(length)
      if (
        fields.length !== 3 ||
        !key ||
        seen.has(key) ||
        !/^\d+$/.test(length) ||
        !Number.isSafeInteger(size) ||
        size > 256 * 1024 * 1024 ||
        !/^[A-Za-z0-9+/]{43}=$/.test(sum)
      )
        throw new Error('Invalid manifest row ' + (index + 1))
      seen.add(key)
      const offset = bytes
      bytes += size
      return { key, sum, size, offset, number: index + 1 }
    })
  if (bytes !== total || rows.length !== expected) throw new Error('Incomplete archive')
  let phase = 'archive',
    number = 0
  try {
    for (const row of rows) {
      number = row.number
      verify(await read(row.offset, row.size), row)
    }
    // Never start a new transfer into a bucket with conflicting contents.
    phase = 'inventory'
    number = 0
    await inventory(listKeys, seen, false)
    const missing = new Set()
    for (const row of rows) {
      number = row.number
      const existing = await fetchCopy(row.key)
      if (existing === undefined) missing.add(number)
      else verify(existing, row)
    }
    if (auditOnly)
      return { uploaded: 0, verified: rows.length - missing.size, missing: missing.size, bytes }
    for (const row of rows) {
      number = row.number
      if (missing.has(number)) {
        phase = 'archive'
        const data = await read(row.offset, row.size)
        verify(data, row)
        phase = 'upload'
        await put(row.key, data, row.sum, { IfNoneMatch: '*' })
        uploaded++
      }
      phase = 'readback'
      verify(await fetchCopy(row.key), row)
      progress(++verified)
    }
    phase = 'inventory'
    number = 0
    await inventory(listKeys, seen, true)
    return { uploaded, verified, bytes }
  } catch (error) {
    journal({ phase, number, state: 'failed' })
    throw error
  }
}
