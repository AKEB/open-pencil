import { expect, test } from 'bun:test'

import { createS3ObjectStore } from '#cloud/runtime/node'
import { parseCloudServerConfig } from '#cloud/server'
const store = createS3ObjectStore(
  parseCloudServerConfig({
    deployment: 'self-hosted',
    publicURL: 'http://localhost:8787',
    databaseURL: 'postgresql://test:test@localhost/test',
    authSecret: 'integration-test-secret-at-least-32-characters',
    s3Endpoint: 'http://localhost:9000',
    s3Region: 'us-east-1',
    s3Bucket: 'openpencil',
    s3AccessKeyId: 'test',
    s3SecretAccessKey: 'test-only'
  })
)
test('A delayed batch cannot issue a fresh download after the permission window ended', async () => {
  await expect(
    store.createDownload({ key: 'design', expiresAt: new Date(Date.now() - 1000) })
  ).rejects.toThrow()
})
test('A download issued just before access is revoked cannot outlive the original five-minute window', async () => {
  const expiresAt = new Date(Date.now() + 300000)
  const link = await store.createDownload({ key: 'screen', expiresAt })
  const seconds = Number(new URL(link.url).searchParams.get('X-Amz-Expires'))
  expect(seconds).toBeGreaterThan(0)
  expect(seconds).toBeLessThanOrEqual(300)
  expect(link.expiresAt).toBe(expiresAt.toISOString())
})
