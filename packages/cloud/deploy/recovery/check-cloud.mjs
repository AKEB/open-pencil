import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { uploadCloudObject } from '#cloud/client/files/objects'
import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { createS3ObjectStore } from '#cloud/runtime/s3/objects'
import { createDocumentService } from '#cloud/server/documents/service'
import { createDocumentVersionService } from '#cloud/server/documents/versions/service'

export async function checkCopy({ initCodec, parseFigFile, exportFigFile }) {
  const dir = process.argv[2]
  const read = (name) => readFileSync(join(dir, name), 'utf8').trim()
  const db = createPostgresCloudDatabase({
    connectionString:
      'postgres://postgres:' +
      encodeURIComponent(read('pw')) +
      '@127.0.0.1:54975/drill75' +
      (process.argv[4] === 'isolated' ? 'isolated' : '')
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
  const versions = createDocumentVersionService(db, objects)
  const hash = (b) => createHash('sha256').update(b).digest('base64')
  const result = {
    documents: 0,
    blank: 0,
    revisions: 0,
    versions: 0,
    trash: 0,
    verifiedImages: 0,
    edit: false
  }
  const started = Date.now()
  let step = 'inventory'
  async function get(ref) {
    const { url, headers } = ref.download
    assert.ok(new URL(url).origin === 'http://127.0.0.1:8395')
    const resp = await fetch(url, { headers, redirect: 'error' })
    assert.ok(resp.ok, 'download ' + resp.status)
    const data = await resp.arrayBuffer()
    assert.ok(
      data.byteLength === Number(ref.byteSize) && hash(new Uint8Array(data)) === ref.checksum,
      'checksum mismatch'
    )
    return data
  }
  try {
    const docs = await db.selectFrom('document').selectAll().execute()
    const revs = await db
      .selectFrom('documentRevision as r')
      .innerJoin('storageObject as s', 's.id', 'r.storageObjectId')
      .select(['s.objectKey', 's.byteSize', 's.checksum', 'r.id', 'r.documentId', 'r.createdAt'])
      .execute()
    const named = await db.selectFrom('documentVersion').selectAll().execute()
    const all = await db.selectFrom('storageObject').selectAll().execute()
    const manifest = new Set(read('objects.list').split(/\r?\n/))
    assert.deepEqual([docs.length, revs.length, named.length, all.length], [9, 34, 9, 2099])
    assert.ok(
      all.every((s) => manifest.has([s.objectKey, s.checksum, s.byteSize].join('|'))),
      'inventory mismatch'
    )
    const latest = revs.reduce((latest, r) => Math.max(latest, new Date(r.createdAt).getTime()), 0)
    process.stdout.write(
      String(
        JSON.stringify({
          latest: new Date(latest),
          ageSeconds: Math.round((started - latest) / 1000),
          inventory: all.length
        })
      ) + '\n'
    )
    if (process.argv[3] === 'check') {
      await initCodec()
      let candidate
      for (const d of docs) {
        step = 'permissions'
        const user = d.createdBy
        if (d.deletedAt) {
          await assert.rejects(service.access(user, d.id))
          await service.trash.restore(user, d.id)
          result.trash++
        }
        await service.access(user, d.id)
        if (!d.currentRevisionId) {
          assert.ok(!revs.some((r) => r.documentId === d.id))
          result.blank++
        } else {
          step = 'open'
          const ref = await service.download(user, d.id)
          assert.ok(ref.revisionId === d.currentRevisionId)
          if (!ref.images.length && (!candidate || ref.byteSize < candidate.ref.byteSize))
            candidate = { user, ref, id: d.id }
        }
        result.documents++
      }
      for (const v of named) {
        step = 'named'
        const d = docs.find((d) => d.id === v.documentId)
        const ref = await versions.download(d.createdBy, d.id, v.id)
        assert.ok(ref.document.revisionId === v.revisionId)
        await get(ref.document)
        result.versions++
      }
      for (const rev of revs.sort((a, b) => Number(a.byteSize) - Number(b.byteSize))) {
        step = 'revision'
        const download = await objects.createDownload({
          key: rev.objectKey,
          expiresAt: new Date(Date.now() + 600000)
        })
        const graph = await parseFigFile(await get({ ...rev, download }))
        assert.ok(Array.from(graph.getAllNodes()).length > 0)
        result.revisions++
        process.stdout.write(
          String(
            JSON.stringify({
              revision: result.revisions,
              nodes: Array.from(graph.getAllNodes()).length
            })
          ) + '\n'
        )
      }
      step = 'images'
      const images = new Map()
      for (const d of docs.filter((d) => d.currentRevisionId)) {
        const ref = await service.download(d.createdBy, d.id)
        for (const image of ref.images) images.set(image.checksum, image)
      }
      for (const image of images.values()) {
        await get(image)
        result.verifiedImages++
      }
      assert.equal(result.verifiedImages, 2065)
      step = 'edit'
      const { user, id } = candidate
      const ref = await service.download(user, id)
      const graph = await parseFigFile(await get(ref))
      const layer = graph.createNode('FRAME', graph.getPages()[0].id, { width: 320, height: 240 })
      assert.ok(layer)
      const name = 'Restored copy ' + started
      graph.updateNode(layer.id, { name })
      const bytes = await exportFigFile(graph)
      const checksum = hash(bytes)
      const cloud = { createUpload: (id, input) => service.createUpload(user, id, input) }
      const upload = await uploadCloudObject({
        cloud,
        documentId: id,
        checksum,
        bytes,
        baseRevision: ref.revisionId,
        objectFetch: fetch
      })
      await service.commitUpload(user, upload.uploadId, {
        checksum,
        multipart: upload.multipart,
        images: []
      })
      const fresh = await service.download(user, id)
      assert.ok(fresh.revisionId !== ref.revisionId)
      const reopened = await parseFigFile(await get(fresh))
      assert.ok(reopened.getAllNodes().some((n) => n.id === layer.id && n.name === name))
      result.edit = true
      process.stdout.write(
        String(JSON.stringify({ ...result, elapsedMs: Date.now() - started })) + '\n'
      )
    }
  } catch (e) {
    console.error(
      JSON.stringify({
        step,
        ...result,
        error: e.name,
        code: e.code,
        location: e.stack
          ?.split('\n')
          .filter((l) => l.includes(' at '))
          .slice(0, 3)
      })
    )
    process.exitCode = 1
  } finally {
    await db.destroy()
  }
}
