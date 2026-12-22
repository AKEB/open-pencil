import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { restore } from './recovery.mjs'

const sha = (b) => createHash('sha256').update(b).digest('base64')
const body = Buffer.from('illustration')
const manifest = ['cover', 'screen'].map((k) => [k, sha(body), body.length].join('|')).join('\n')
function setup() {
  const bucket = new Map()
  const restoreCopy = (index = manifest, data = Buffer.concat([body, body])) =>
    restore({
      manifest: index,
      total: data.length,
      expected: 2,
      read: async (offset, size) => data.subarray(offset, offset + size),
      fetchCopy: async (key) => bucket.get(key),
      put: async (key, value) => bucket.set(key, Buffer.from(value))
    })
  return { bucket, restoreCopy }
}
test('A restarted transfer reads back completed images and uploads only missing ones', async () => {
  const { bucket, restoreCopy } = setup()
  bucket.set('cover', body)
  assert.deepEqual(await restoreCopy(), { uploaded: 1, verified: 2, bytes: 24 })
  assert.deepEqual(bucket.get('screen'), body)
})
test('An incomplete backup must not publish a single object', async () => {
  const { bucket, restoreCopy } = setup()
  await assert.rejects(restoreCopy(manifest, body))
  await assert.rejects(restoreCopy(manifest.replace('screen', 'cover')))
  await assert.rejects(restoreCopy(manifest, Buffer.alloc(24)))
  assert.equal(bucket.size, 0)
})
test('A mismatched object stops recovery without overwriting it', async () => {
  const { bucket, restoreCopy } = setup()
  bucket.set('cover', Buffer.alloc(12))
  await assert.rejects(restoreCopy())
  assert.deepEqual(bucket.get('cover'), Buffer.alloc(12))
})
test('A successful upload response alone does not count as a restored image', async () => {
  await assert.rejects(
    restore({
      manifest,
      total: 24,
      expected: 2,
      read: async () => body,
      put: async () => undefined,
      fetchCopy: async () => undefined
    })
  )
})

test('A conflict at the end of a partially restored bucket prevents all new writes', async () => {
  const { bucket, restoreCopy } = setup()
  bucket.set('screen', Buffer.from('other design'))
  await assert.rejects(restoreCopy(), /object 2/)
  assert.deepEqual([...bucket.keys()], ['screen'])
})
test('A large restore reports the failed phase and ordinal without disclosing storage keys', async () => {
  const log = []
  const failure = new Error('sensitive-key')
  await assert.rejects(
    restore({
      manifest,
      total: 24,
      expected: 2,
      read: async () => body,
      fetchCopy: async () => undefined,
      put: async () => {
        throw failure
      },
      journal: (event) => log.push(event)
    }),
    failure
  )
  assert.deepEqual(log.at(-1), { phase: 'upload', number: 1, state: 'failed' })
  assert.doesNotMatch(JSON.stringify(log), /cover|screen|sensitive-key/)
})

test('an operator can audit a partial target without uploading any missing designs', async () => {
  const writes = []
  const audit = await restore({
    manifest,
    total: 24,
    expected: 2,
    read: async () => body,
    fetchCopy: async (key) => (key === 'cover' ? body : undefined),
    put: async (key) => writes.push(key),
    auditOnly: true
  })
  assert.deepEqual(writes, [])
  assert.deepEqual(audit, { uploaded: 0, verified: 1, missing: 1, bytes: 24 })
})
test('if another writer wins after inventory its newer design is never overwritten', async () => {
  const newer = Buffer.from('other design')
  let current
  const options = {
    manifest: manifest.split('\n')[0],
    total: 12,
    expected: 1,
    read: async () => body,
    fetchCopy: async () => current,
    put: async (_key, data, _sum, condition) => {
      current = newer
      if (condition?.IfNoneMatch === '*')
        throw Object.assign(new Error('Already exists'), { name: 'PreconditionFailed' })
      current = data
    }
  }
  await assert.rejects(restore(options))
  assert.equal(current, newer)
})

test('a stale object on the next inventory page stops the drill before the first upload without disclosing its name', async () => {
  const writes = [],
    log = []
  for (const auditOnly of [true, false]) {
    await assert.rejects(
      restore({
        manifest,
        total: 24,
        expected: 2,
        auditOnly,
        read: async () => body,
        async *listKeys() {
          yield 'cover'
          yield 'private-from-another-project'
        },
        fetchCopy: async (key) => (key === 'cover' ? body : undefined),
        put: async (key) => writes.push(key),
        journal: (event) => log.push(event)
      }),
      /^Error: Unexpected object in recovery bucket$/
    )
  }
  assert.deepEqual(writes, [])
  assert.equal(log.length, 2)
  assert.equal(JSON.stringify(log).includes('private'), false)
})
test('a competing deletion after read-back prevents a successful recovery report', async () => {
  const objects = new Map()
  let scans = 0
  await assert.rejects(
    restore({
      manifest,
      total: 24,
      expected: 2,
      read: async () => body,
      async *listKeys() {
        if (++scans === 2) objects.delete('cover')
        yield* objects.keys()
      },
      fetchCopy: async (key) => objects.get(key),
      put: async (key, data) => objects.set(key, data)
    }),
    /Incomplete recovery bucket/
  )
  assert.equal(scans, 2)
})

test('T013 T210 | no partial publication on a corrupt tail, resume 2099 assets without overwriting verified images', async () => {
  const source = Array.from({ length: 2099 }, (_, i) => Buffer.from('Artwork ' + i))
  const index = source
    .map((data, i) => ['object/' + i, sha(data), data.length].join('|'))
    .join('\n')
  const archive = Buffer.concat(source),
    bucket = new Map()
  const run = (opts = {}) =>
    restore({
      manifest: index,
      total: archive.length,
      expected: source.length,
      read: async (offset, size) => archive.subarray(offset, offset + size),
      fetchCopy: async (key) => bucket.get(key),
      put: async (key, value) => {
        assert.ok(!bucket.has(key))
        bucket.set(key, Buffer.from(value))
      },
      listKeys: async function* () {
        yield* bucket.keys()
      },
      ...opts
    })
  archive[archive.length - 1] ^= 1
  await assert.rejects(run())
  assert.equal(bucket.size, 0)
  archive[archive.length - 1] ^= 1
  await assert.rejects(
    run({
      progress(n) {
        if (n === 1024) throw new Error('Offline')
      }
    }),
    /Offline/
  )
  assert.equal(bucket.size, 1024)
  assert.deepEqual(await run(), { verified: 2099, uploaded: 1075, bytes: archive.length })
  assert.deepEqual(await run({ auditOnly: true }), {
    uploaded: 0,
    verified: 2099,
    missing: 0,
    bytes: archive.length
  })
  source.forEach((b, i) => assert.deepEqual(bucket.get('object/' + i), b))
})
