// Run from a local checkout against the isolated 0.18.2 recovery drill only.
import { readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { join } from 'node:path'

import {
  S3Client,
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand
} from '@aws-sdk/client-s3'

import { restore } from './recovery.mjs'

const dir = process.argv[2]
const mode = process.argv[3] ?? '--restore'
if (!['--audit', '--restore'].includes(mode) || process.argv.length > 4)
  throw new Error('Expected directory [--audit|--restore]')
const auditOnly = mode === '--audit'
const read = (name) => readFileSync(join(dir, name), 'utf8').trim()
const Bucket = 'drill75'
const s3 = new S3Client({
  endpoint: 'http://127.0.0.1:8395',
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: 'drill', secretAccessKey: read('s3pw') },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  maxAttempts: 3
})
async function* listKeys() {
  let token
  const used = new Set()
  for (;;) {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken: token }))
    for (const item of page.Contents ?? []) yield item.Key
    if (!page.IsTruncated) return
    token = page.NextContinuationToken
    if (!token || used.has(token)) throw new Error('Invalid storage inventory page')
    used.add(token)
  }
}
async function fetchCopy(Key) {
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket, Key }))
    return await obj.Body.transformToByteArray()
  } catch (e) {
    if (e.name === 'NoSuchKey') return undefined
    throw e
  }
}
async function put(Key, Body, sum, condition) {
  await s3.send(
    new PutObjectCommand({
      Bucket,
      Key,
      Body,
      ...condition,
      Metadata: { 'openpencil-sha256': sum }
    })
  )
}
let current = 0
const started = Date.now()
try {
  try {
    await s3.send(new HeadBucketCommand({ Bucket }))
  } catch (e) {
    if (auditOnly || e.$metadata?.httpStatusCode !== 404) throw e
    await s3.send(new CreateBucketCommand({ Bucket }))
  }
  const manifest = read('objects.list')
  const file = openSync(join(dir, 'objects.bin'), 'r')
  try {
    const result = await restore({
      manifest,
      total: fstatSync(file).size,
      expected: 2099,
      auditOnly,
      fetchCopy,
      listKeys,
      put,
      read(offset, size) {
        const data = Buffer.alloc(size)
        if (readSync(file, data, 0, size, offset) !== size)
          throw new Error('Unexpected end of backup')
        return data
      },
      journal(event) {
        console.error(JSON.stringify(event))
      },
      progress(count) {
        current = count
        if (count % 100 === 0)
          process.stdout.write(String(JSON.stringify({ verified: count })) + '\n')
      }
    })
    process.stdout.write(
      String(JSON.stringify({ ...result, elapsedMs: Date.now() - started })) + '\n'
    )
  } finally {
    closeSync(file)
  }
} catch (error) {
  console.error(
    JSON.stringify({
      verified: current,
      error: error.name,
      status: error.$metadata?.httpStatusCode,
      elapsedMs: Date.now() - started
    })
  )
  process.exitCode = 1
} finally {
  s3.destroy()
}
