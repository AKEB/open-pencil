import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { uploadCloudObject } from '#cloud/client/files/objects'
import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { createS3ObjectStore } from '#cloud/runtime/s3/objects'
import { createDocumentService } from '#cloud/server/documents/service'
const dir = process.argv[2]
const paired = process.argv[3] === '--paired'
const count = paired ? 2097 : 2064
const read = (name) => readFileSync(join(dir, name), 'utf8').trim()
const db = createPostgresCloudDatabase({
  connectionString:
    'postgres://postgres:' + encodeURIComponent(read('pw')) + '@127.0.0.1:54975/drill78'
})
const objects = createS3ObjectStore({
  s3Endpoint: 'http://127.0.0.1:8395',
  s3Region: 'us-east-1',
  s3ForcePathStyle: true,
  s3AccessKeyId: 'drill',
  s3SecretAccessKey: read('s3pw'),
  s3Bucket: 'drill75',
  s3ChecksumVerification: 'metadata'
})
const service = createDocumentService(db, objects, {
  technicalMaximumUploadBytes: 256 * 1024 * 1024
})
import { crc32, deflateSync } from 'node:zlib'

import { uploadCloudImages } from '#cloud/client/files/images'
function uint(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function chunk(kind, body) {
  const content = Buffer.concat([Buffer.from(kind), body])
  return Buffer.concat([uint(body.length), content, uint(crc32(content))])
}
function picture(i) {
  const pixels = Buffer.alloc(260 * (1 + 520 * 4))
  for (let y = 0; y < 260; y++) {
    const pos = y * 2081
    pixels.fill(Buffer.from([i % 256, i >> 8, y, 255]), pos + 1, pos + 2081)
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(520), uint(260), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels, { level: 0 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
const hash = (b) => createHash('sha256').update(b).digest('base64')
const workspaceId = crypto.randomUUID(),
  documentId = crypto.randomUUID()
const user = 'drill-owner',
  reader = 'drill-reader'
const cloud = {
  createUpload: (id, input) => service.createUpload(user, id, input),
  requestImageUploads: async (id, input) =>
    (await service.requestImageUploads(user, id, input)).uploads,
  commitImageUploads: (id, uploads) => service.commitImageUploads(user, id, uploads)
}
async function save(file, baseRevision, images) {
  const bytes = readFileSync('tests/fixtures/handoff/' + file + '.fig')
  const checksum = hash(bytes)
  const upload = await uploadCloudObject({
    cloud,
    documentId,
    checksum,
    bytes,
    baseRevision,
    objectFetch: fetch
  })
  await service.commitUpload(user, upload.uploadId, {
    checksum,
    multipart: upload.multipart,
    images
  })
  return service.download(reader, documentId)
}
try {
  await db
    .insertInto('workspace')
    .values({
      id: workspaceId,
      name: 'Recovery',
      slug: 'test-' + workspaceId,
      ownerId: user,
      createdBy: user
    })
    .execute()
  await db
    .insertInto('workspaceMember')
    .values([
      { userId: user, workspaceId, role: 'admin' },
      { userId: reader, workspaceId, role: 'viewer' }
    ])
    .execute()
  await db
    .insertInto('document')
    .values({ id: documentId, workspaceId, name: 'Large', createdBy: user })
    .execute()
  const old = await save('booking', null, [])
  const refs = new Map()
  let total = 0
  for (let i = 0; i < count; i += 64) {
    const startIndex = i
    const images = Array.from({ length: Math.min(64, count - i) }, (_, j) => {
      const bytes = picture(startIndex + j)
      const checksum = hash(bytes)
      refs.set(createHash('sha1').update(bytes).digest('hex'), checksum)

      return { bytes, checksum }
    })
    total += images.reduce((sum, image) => sum + image.bytes.length, 0)
    const submit = (objectFetch) => uploadCloudImages({ cloud, documentId, images, objectFetch })
    if (i === 1024) {
      await assert.rejects(
        submit(() => Promise.reject(new TypeError('offline'))),
        /offline/
      )
      assert.equal((await service.download(reader, documentId)).revisionId, old.revisionId)
      process.stdout.write(String('Old revision intact after interruption') + '\n')
    }
    await submit(fetch)
    if (i === 1024)
      await submit(() => {
        throw new Error('duplicate upload')
      })
  }
  assert.equal(refs.size, count)
  const fresh = await save(
    'offers',
    old.revisionId,
    Array.from(refs, ([name, checksum]) => ({ name, checksum }))
  )
  assert.notEqual(fresh.revisionId, old.revisionId)
  async function get(ref) {
    const response = await fetch(ref.download.url, {
      headers: ref.download.headers,
      redirect: 'error'
    })
    assert.ok(response.ok)
    const bytes = new Uint8Array(await response.arrayBuffer())
    assert.equal(hash(bytes), ref.checksum)
    return bytes
  }
  writeFileSync(join(dir, 'reopened.fig'), await get(fresh))
  for (const image of fresh.images) {
    assert.equal(refs.get(image.name), image.checksum)
    await get(image)
    refs.delete(image.name)
  }
  assert.equal(refs.size, 0)
  await assert.rejects(
    cloud.createUpload(documentId, {
      baseRevisionId: fresh.revisionId,
      byteSize: 256 * 1024 * 1024 + 1,
      checksum: fresh.checksum
    }),
    (e) => e.constructor.name === 'UploadInvalidError'
  )
  assert.equal((await service.download(reader, documentId)).revisionId, fresh.revisionId)
  process.stdout.write(String(JSON.stringify({ total, images: fresh.images.length })) + '\n')
} finally {
  await db.destroy()
}
