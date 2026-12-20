import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'

// Run by the library publisher, never by a browser. Reviewers hold no S3 write credential.
import { fromUint8Array, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { COMPONENT_LIBRARY_SCHEMA_VERSION } from '@open-pencil/core/library'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { getObject, getObjectValue, putObject } from '@/app/integrations/storage/s3/client'
import { StorageLibraryCatalog } from '@/app/libraries/catalog/storage'

const id = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,191}$/))
const digest = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
const bucket = v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/))
const approval = v.strictObject({
  action: v.literal('release-library/1'),
  endpoint: v.string(),
  source: bucket,
  target: bucket,
  library: id,
  revision: id,
  sha256: digest,
  previous: v.nullable(digest)
})
const signed = v.strictObject({
  release: approval,
  signature: v.pipe(v.string(), v.regex(/^[A-Za-z0-9+/]{86}==$/))
})
const hash = (data) => createHash('sha256').update(data).digest('hex')
const payload = (record) => Buffer.from(JSON.stringify(v.parse(approval, record)))
export function approve(record, key) {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519')
    throw new Error('Expected reviewer key')
  return { release: record, signature: fromUint8Array(sign(null, payload(record), key)) }
}
export async function candidate(config, target, library, revision) {
  v.parse(bucket, target)
  v.parse(id, library)
  v.parse(id, revision)
  const endpoint = new URL(config.endpoint)
  if (
    (endpoint.protocol !== 'https:' && endpoint.hostname !== '127.0.0.1') ||
    endpoint.origin !== config.endpoint ||
    config.bucket === target
  )
    throw new Error('Expected independent release store')
  const root = 'open-pencil/libraries/' + library
  const key = root + '/revisions/' + revision + '.json'
  const bytes = await getObject(config, key)
  if (!bytes) throw new Error('Missing proposal')
  const reader = new StorageLibraryCatalog({
    getObject: async (path) => (path === key ? bytes : null)
  })
  const { manifest } = await reader.getRevision(library, revision)
  const head = root + '/manifest.json'
  const current = await getObjectValue({ ...config, bucket: target }, head)
  const release = v.parse(approval, {
    action: 'release-library/1',
    endpoint: config.endpoint,
    source: config.bucket,
    target,
    library,
    revision,
    sha256: hash(bytes),
    previous: current.bytes ? hash(current.bytes) : null
  })
  return { release, current, bytes, manifest, head, key }
}
export async function promote(config, bucket, record, reviewer) {
  const { release, signature } = v.parse(signed, record)
  if (
    reviewer.type !== 'public' ||
    reviewer.asymmetricKeyType !== 'ed25519' ||
    !verify(null, payload(release), reviewer, toUint8Array(signature))
  )
    throw new Error('Approval denied')
  const result = await candidate(config, bucket, release.library, release.revision)
  if (!payload(result.release).equals(payload(release))) throw new Error('Stale proposal')
  const dest = { ...config, bucket }
  const { manifest, current, bytes, key, head } = result
  if (current.bytes && !current.etag) throw new Error('No conditional writes')
  const existing = await getObject(dest, key)
  if (existing && hash(existing) !== release.sha256) throw new Error('Replaced revision')
  if (!existing)
    await putObject(dest, key, bytes, 'application/json', undefined, { ifNoneMatch: '*' })
  const summary = {
    libraryId: manifest.libraryId,
    name: manifest.name,
    latestRevisionId: manifest.revisionId,
    publishedAt: manifest.publishedAt,
    assetCount: manifest.assets.length
  }
  await putObject(
    dest,
    head,
    JSON.stringify({ schemaVersion: COMPONENT_LIBRARY_SCHEMA_VERSION, summary }),
    'application/json',
    undefined,
    current.bytes ? { ifMatch: current.etag } : { ifNoneMatch: '*' }
  )
}
if (import.meta.main) {
  const [command, file, arg] = process.argv.slice(2)
  const env = process.env
  const config = {
    endpoint: env.S3_ENDPOINT,
    region: env.AWS_REGION ?? 'us-east-1',
    bucket: env.DRAFT_BUCKET,
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY
  }
  const read = async (schema) =>
    v.parse(
      v.pipe(v.string(), v.maxLength(4096), v.parseJson(), schema),
      await readFile(file, 'utf8')
    )
  await initCodec()
  if (command === 'prepare')
    process.stdout.write(
      JSON.stringify((await candidate(config, env.RELEASE_BUCKET, file, arg)).release) + '\n'
    )
  else if (command === 'approve')
    process.stdout.write(
      JSON.stringify(approve(await read(approval), createPrivateKey(await readFile(arg)))) + '\n'
    )
  else if (command === 'release')
    await promote(
      config,
      env.RELEASE_BUCKET,
      await read(signed),
      createPublicKey(await readFile(env.REVIEWER_PUBLIC_KEY))
    )
  else throw new Error('Expected prepare, approve or release')
}
