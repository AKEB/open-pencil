import { contractClient } from '#cloud-tests/helpers/contract'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import {
  createCloudApp,
  createBetterAuthAdapter,
  parseCloudServerConfig,
  type CloudActor
} from '#cloud/server'

const config = parseCloudServerConfig({
  deployment: 'self-hosted',
  publicURL: 'http://localhost:8787',
  databaseURL: 'postgresql://test:test@localhost/test',
  authSecret: 'integration-test-secret-at-least-32-characters',
  s3Endpoint: 'http://localhost:9000',
  s3Region: 'us-east-1',
  s3Bucket: 'openpencil',
  s3AccessKeyId: 'openpencil',
  s3SecretAccessKey: 'openpencil-secret'
})

export const actor: CloudActor = {
  userId: 'alice',
  email: 'alice@example.com',
  name: 'Alice'
}
export const checksum = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

export async function testApp(
  initialActor: CloudActor = actor,
  guests = false,
  requirePassword = false,
  auditAccess = false
) {
  let currentActor: CloudActor | null = initialActor
  const runtime = await createCloudTestDatabase()
  const objects = createMemoryObjectStore()
  const app = createCloudApp({
    config: guests
      ? parseCloudServerConfig({
          ...config,
          auditAccess,
          staticEntitlements: { sharing: { links: true, guestView: true, requirePassword } }
        })
      : config,
    database: runtime.database,
    auth: createBetterAuthAdapter(config, runtime.database),
    objects: objects.store,
    resolveSession: async () => currentActor
  })
  const api = contractClient(app)
  const workspace = await api.workspaces.create({
    body: { name: 'Documents', slug: 'documents-team' }
  })
  return {
    runtime,
    app,
    objects,
    api,
    workspaceId: workspace.workspace.id,
    setActor: (value: CloudActor | null) => {
      currentActor = value
    }
  }
}
