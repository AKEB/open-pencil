// Isolated process, real catalog and promotion clients, in-memory S3 operations.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { S3Client, S3ServiceException } from '@aws-sdk/client-s3'
const store = new Map()
const phases = ['publish', 'place', 'revise', 'accept', 'verify', 'approve', 'readers', 'retired']
const dir = await mkdtemp(join(tmpdir(), 'library-lab-'))
const saved = S3Client.prototype.send
const args = process.argv
const env = { ...process.env }
let phase
function deny(status) {
  throw new S3ServiceException({
    $fault: 'client',
    message: 'S3 denied ' + status,
    $metadata: { httpStatusCode: status },
    name: status === 404 ? 'NoSuchKey' : 'AccessDenied'
  })
}
try {
  process.env.AWS_ACCESS_KEY_ID = 'author'
  process.env.AWS_SECRET_ACCESS_KEY = crypto.randomUUID()
  S3Client.prototype.send = async function (command) {
    const { Bucket, Key, Body, Prefix, IfMatch, IfNoneMatch } = command.input
    const role = (await this.config.credentials()).accessKeyId
    const action = command.constructor.name
    if (
      role !== 'author' &&
      (Bucket !== 'approved' ||
        !['GetObjectCommand', 'ListObjectsV2Command'].includes(action) ||
        (role === 'red' && phase === 'retired'))
    )
      deny(403)
    if (action === 'CreateBucketCommand') {
      store.set(Bucket, new Map())
      return {}
    }
    const bucket = store.get(Bucket)
    const current = bucket.get(Key)
    if (action === 'ListObjectsV2Command')
      return {
        Contents: [...bucket.keys()]
          .filter((k) => k.startsWith(Prefix ?? ''))
          .map((k) => ({ Key: k }))
      }
    if (action === 'GetObjectCommand') {
      if (!current) deny(404)
      return {
        ETag: current.etag,
        Body: { transformToByteArray: async () => current.bytes.slice() }
      }
    }
    assert.equal(action, 'PutObjectCommand')
    if ((IfNoneMatch === '*' && current) || (IfMatch && IfMatch !== current?.etag)) deny(412)
    let bytes
    if (Body instanceof Blob) bytes = new Uint8Array(await Body.arrayBuffer())
    else if (typeof Body === 'string') bytes = new TextEncoder().encode(Body)
    else bytes = new Uint8Array(Body)
    bucket.set(Key, { bytes, etag: crypto.randomUUID() })
    return {}
  }
  for (phase of phases) {
    process.argv = [...args.slice(0, 2), phase, join(dir, 'shop.fig'), 'http://127.0.0.1:3000']
    await import('./library-s3.mjs?phase=' + phase)
  }
  assert.ok(store.get('approved').size > 1)
  process.stdout.write(
    'PASS F033 F034 | approved revision only, red loses access while blue keeps it\n'
  )
} finally {
  S3Client.prototype.send = saved
  process.argv = args
  for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) {
    if (env[key] === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = env[key]
  }
  await rm(dir, { recursive: true, force: true })
}
