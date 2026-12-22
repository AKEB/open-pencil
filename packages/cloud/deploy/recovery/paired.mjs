import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, openSync, closeSync, unlinkSync, readSync, writeSync } from 'node:fs'
import { join } from 'node:path'

import { uploadCloudObject } from '#cloud/client/files/objects'
import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { createS3ObjectStore } from '#cloud/runtime/s3/objects'
import { migrateCloudDatabase } from '#cloud/server/db/migrate'
import { createDocumentService } from '#cloud/server/documents/service'
import { migrateServicesDatabase } from '#cloud/services/db/migrate'
import { reconcileUsage } from '#cloud/services/reconcile'
import {
  S3Client,
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command
} from '@aws-sdk/client-s3'
import { sql } from 'kysely'

import { repoPath } from '@open-pencil/test-support/paths'

import { restore } from './recovery.mjs'
import { recoveryTargets } from './targets.mjs'

const [, , dir, mode, container] = process.argv
const read = (name) => readFileSync(join(dir, name), 'utf8').trim()
const db = (name, user = 'postgres', password = read('pw')) =>
  createPostgresCloudDatabase({
    connectionString:
      'postgres://' + user + ':' + encodeURIComponent(password) + '@127.0.0.1:54975/' + name
  })
const credentials = { accessKeyId: 'drill', secretAccessKey: read('s3pw') }
const endpoint = 'http://127.0.0.1:8395'
const secondary = 'http://127.0.0.1:8396'
const connectStore = (address) =>
  new S3Client({
    endpoint: address,
    credentials,
    forcePathStyle: true,
    region: 'us-east-1',
    requestChecksumCalculation: 'WHEN_REQUIRED'
  })
const origin = connectStore(endpoint)
const s3 = connectStore(secondary)
const source = db('drill78')
const target = db('restored')
const owner = 'drill-owner',
  reader = 'drill-reader'
const original = 'drill75',
  copy = 'restore145'
const checksum = (bytes) => createHash('sha256').update(bytes).digest('base64')
const log = (result) => process.stdout.write(JSON.stringify(result) + '\n')

function service(database, bucket) {
  return createDocumentService(
    database,
    createS3ObjectStore({
      s3Endpoint: bucket === copy ? secondary : endpoint,
      s3Region: 'us-east-1',
      s3ForcePathStyle: true,
      s3Bucket: bucket,
      s3ChecksumVerification: 'metadata',
      s3AccessKeyId: credentials.accessKeyId,
      s3SecretAccessKey: credentials.secretAccessKey
    }),
    { technicalMaximumUploadBytes: 256 * 1024 * 1024 }
  )
}
async function save(api, documentId, baseRevision) {
  const bytes = readFileSync(repoPath('tests/fixtures/handoff/rooms.fig'))
  const sum = checksum(bytes)
  const upload = await uploadCloudObject({
    cloud: { createUpload: (id, input) => api.createUpload(owner, id, input) },
    documentId,
    checksum: sum,
    bytes,
    baseRevision,
    objectFetch: fetch
  })
  await api.commitUpload(owner, upload.uploadId, {
    checksum: sum,
    multipart: upload.multipart,
    images: []
  })
  return api.download(owner, documentId)
}
async function* listKeys() {
  let token
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: copy, ContinuationToken: token }))
    for (const item of page.Contents ?? []) yield item.Key
    token = page.NextContinuationToken
  } while (token)
}
async function get(Bucket, Key) {
  try {
    const result = await (Bucket === copy ? s3 : origin).send(new GetObjectCommand({ Bucket, Key }))
    return await result.Body.transformToByteArray()
  } catch (error) {
    if (error.name === 'NoSuchKey') return undefined
    throw error
  }
}

async function archiveToDisk(rows, fd) {
  let total = 0
  for (const row of rows) {
    const data = await get(original, row.objectKey)
    assert.equal(data?.byteLength, Number(row.byteSize))
    assert.equal(checksum(data), row.checksum)
    let index = 0
    while (index < data.length) {
      const count = writeSync(fd, data, index, data.length - index, total + index)
      assert.ok(count > 0)
      index += count
    }
    total += data.length
  }
  return total
}

function readBlock(fd, offset, size) {
  const data = Buffer.alloc(size)
  let index = 0
  while (index < size) {
    const n = readSync(fd, data, index, size - index, offset + index)
    if (!n) throw new Error('Truncated archive')
    index += n
  }
  return data
}

async function transfer(rows, fd, total) {
  const job = {
    manifest: rows.map((row) => [row.objectKey, row.checksum, row.byteSize].join('|')).join('\n'),
    total,
    expected: 2099,
    listKeys,
    read: (offset, size) => readBlock(fd, offset, size),
    fetchCopy: (key) => get(copy, key),
    put: (Key, Body, sum, condition) =>
      s3.send(
        new PutObjectCommand({
          Bucket: copy,
          Key,
          Body,
          ...condition,
          Metadata: { 'openpencil-sha256': sum }
        })
      )
  }
  let writes = 0
  await assert.rejects(
    restore({
      ...job,
      read: (offset, size) => {
        const block = readBlock(fd, offset, size)
        if (offset + size === total) block[block.length - 1] ^= 1
        return block
      },
      put: async () => {
        writes++
      }
    }),
    /Data mismatch/
  )
  assert.equal(writes, 0)
  log({ tamperedByteRejected: true, writes })
  await assert.rejects(
    restore({
      ...job,
      progress: (n) => {
        if (n === 1024) throw new Error('Power loss')
      }
    }),
    /Power loss/
  )
  const audit = await restore({ ...job, auditOnly: true })
  assert.equal(audit.missing, 1075)
  log(audit)
  const result = await restore(job)
  assert.equal(result.verified, 2099)
  assert.equal(result.uploaded, 1075)
  log(result)
}

async function verifyRotation() {
  // A unique, unprivileged fixture role, never the database administrator.
  const name = 'drill_' + randomUUID().replaceAll('-', '')
  const first = randomUUID(),
    second = randomUUID()
  const connect = async (password) => {
    const client = db('restored', name, password)
    try {
      await sql`select 1`.execute(client)
    } finally {
      await client.destroy()
    }
  }
  await sql`create role ${sql.id(name)} login password ${sql.lit(first)}`.execute(target)
  await connect(first)
  await sql`alter role ${sql.id(name)} password ${sql.lit(second)}`.execute(target)
  await assert.rejects(connect(first), (error) => error.code === '28P01')
  await connect(second)
}

async function drill(fd) {
  assert.match(container, /^[0-9a-f]{64}$/)
  const run = (...args) => execFileSync('podman', ['exec', container, ...args])
  const id = randomUUID(),
    receipt = randomUUID()
  const doc = await source.selectFrom('document').selectAll().executeTakeFirstOrThrow()
  await sql`insert into services_usage (id,workspace_id,user_id,model_id,input_tokens,output_tokens,credits,pending,quoted_input,quoted_output,input_limit,output_limit,account_id,created_at)
 values (${id},${doc.workspaceId},'designer','local',0,0,50,true,1000000,2000000,10,20,'shop',now() - interval '20 minutes')`.execute(
    source
  )
  const api = service(source, original)
  const baseline = await api.download(reader, doc.id)
  const snapshotAt = Date.now()
  // pg_dump and the object list use exactly the same MVCC snapshot.
  const rows = await source
    .transaction()
    .setIsolationLevel('repeatable read')
    .execute(async (tx) => {
      const result = await sql`select pg_export_snapshot() as token`.execute(tx)
      const token = result.rows[0].token
      const rows = await tx.selectFrom('storageObject').selectAll().orderBy('objectKey').execute()
      assert.equal(rows.length, 2099)
      const latest = await save(api, doc.id, baseline.revisionId)
      assert.notEqual(latest.revisionId, baseline.revisionId)
      await source.deleteFrom('workspaceMember').where('userId', '=', reader).execute()
      await assert.rejects(api.access(reader, doc.id))
      run(
        'pg_dump',
        '-U',
        'postgres',
        '-Fc',
        '--snapshot=' + token,
        '-f',
        '/tmp/paired.dump',
        'drill78'
      )
      return rows
    })
  const archived = await archiveToDisk(rows, fd)
  const expected = (await api.download(owner, doc.id)).checksum
  await source.destroy()
  const fixture = process.argv[5]
  assert.match(fixture, /^[a-f0-9]{64}$/)
  assert.equal(
    execFileSync('podman', [
      'inspect',
      '--format',
      '{{index .Config.Labels "mglabs.fixture"}}',
      fixture
    ])
      .toString()
      .trim(),
    'source150'
  )
  execFileSync('podman', ['stop', '-t', '1', fixture])
  const offlineTimeoutMs = 3000
  await assert.rejects(fetch(endpoint, { signal: AbortSignal.timeout(offlineTimeoutMs) }))
  log({ sourceOffline: true })
  const started = Date.now()
  run('createdb', '-U', 'postgres', 'restored')
  run('pg_restore', '--exit-on-error', '-U', 'postgres', '-d', 'restored', '/tmp/paired.dump')
  await migrateCloudDatabase(target)
  await migrateServicesDatabase(target)
  const initial = await target.selectFrom('documentRevision').select('id').execute()
  assert.equal(initial.length, 2)
  assert.deepEqual(
    await target
      .selectFrom('storageObject')
      .select(['objectKey', 'checksum', 'byteSize'])
      .orderBy('objectKey')
      .execute(),
    rows.map(({ objectKey, checksum, byteSize }) => ({ objectKey, checksum, byteSize }))
  )
  // Apply the post-snapshot revocation before making restored documents available.
  const revoked = await target
    .deleteFrom('workspaceMember')
    .where('userId', '=', reader)
    .executeTakeFirst()
  assert.equal(Number(revoked.numDeletedRows), 1)
  await verifyRotation()
  await transfer(rows, fd, archived)
  const restored = service(target, copy)
  await assert.rejects(restored.access(reader, doc.id))
  const current = await restored.download(owner, doc.id)
  assert.equal(current.revisionId, baseline.revisionId)
  assert.equal(current.images.length, 2097)
  const next = await save(restored, doc.id, current.revisionId)
  assert.equal(next.checksum, expected)
  assert.notEqual(next.revisionId, current.revisionId)
  for (const state of ['settled', 'unchanged']) {
    const result = await reconcileUsage(
      target,
      {
        accountId: 'shop',
        modelId: 'local',
        id,
        receipt,
        inputTokens: 5,
        outputTokens: 5,
        billedCredits: 15
      },
      true
    )
    assert.equal(result.status, state)
  }
  const report = recoveryTargets(started - snapshotAt, Date.now() - started, process.env)
  log({
    ...report,
    history: initial.length,
    replayed: 1,
    revoked: 1,
    settlements: 1,
    oldDatabasePasswordRejected: true,
    archived
  })
  assert.deepEqual(report.missed, [], 'Recovery objective exceeded')
}

try {
  if (mode === 'init') {
    await migrateCloudDatabase(source)
    await migrateServicesDatabase(source)
    await origin.send(new CreateBucketCommand({ Bucket: original }))
    await s3.send(new CreateBucketCommand({ Bucket: copy }))
    log({ ready: true })
  } else if (mode === 'restore') {
    const path = join(dir, 'objects-' + randomUUID())
    const fd = openSync(path, 'wx+', 0o600)
    try {
      unlinkSync(path)
      await drill(fd)
    } finally {
      closeSync(fd)
    }
  } else throw new Error('Use paired.sh')
} finally {
  origin.destroy()
  s3.destroy()
  await source.destroy()
  await target.destroy()
}
