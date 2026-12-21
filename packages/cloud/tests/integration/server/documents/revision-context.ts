import { contractClient } from '#cloud-tests/helpers/contract'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import {
  CLOUD_FEATURE_KEYS,
  createBetterAuthAdapter,
  createCloudApp,
  createDefaultCloudPolicy,
  EntitlementOpenFeatureProvider,
  parseCloudServerConfig,
  StaticEntitlementSource,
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

export const alice: CloudActor = { userId: 'alice', email: 'alice@example.com', name: 'Alice' }
export const DAY_MS = 24 * 60 * 60_000
export const FILE_BYTES = 128

export async function testApp(options: { fullHistory?: boolean; actor?: () => CloudActor } = {}) {
  const runtime = await createCloudTestDatabase()
  const objects = createMemoryObjectStore()
  const policy =
    options.fullHistory === false
      ? createDefaultCloudPolicy(
          new EntitlementOpenFeatureProvider(
            new StaticEntitlementSource({ [CLOUD_FEATURE_KEYS.revisionHistory]: false })
          )
        )
      : undefined
  const restoredDocuments: string[] = []
  /** Each time the server told the document's rooms its history changed. */
  const announcements: string[] = []
  function session(resolveSession: () => Promise<CloudActor>) {
    return createCloudApp({
      config,
      database: runtime.database,
      auth: createBetterAuthAdapter(config, runtime.database),
      objects: objects.store,
      policy,
      resolveSession,
      onDocumentRestored: (documentId) => restoredDocuments.push(documentId),
      onDocumentVersionsChanged: (documentId) => announcements.push(documentId)
    })
  }
  const app = session(async () => options.actor?.() ?? alice)
  const api = contractClient(app)
  const workspace = await api.workspaces.create({ body: { name: 'Studio' } })
  const created = await api.documents.create({
    params: { workspaceId: workspace.workspace.id },
    body: { name: 'Poster' }
  })
  const documentId = created.document.id
  let saves = 0
  let current: string | null = null

  /** Saves the document the way the editor does: an upload, then its commit. */
  async function save(client = api): Promise<string> {
    saves++
    const checksum = `${String.fromCharCode(64 + saves).repeat(43)}=`
    const upload = await client.documents.createUpload({
      params: { documentId },
      body: {
        baseRevisionId: current,
        byteSize: FILE_BYTES,
        checksum,
        contentType: 'application/octet-stream'
      }
    })
    const row = await runtime.database
      .selectFrom('upload')
      .select('objectKey')
      .where('id', '=', upload.id)
      .executeTakeFirstOrThrow()
    objects.put(row.objectKey, {
      byteSize: FILE_BYTES,
      checksum,
      checksumVerification: 'native',
      contentType: 'application/octet-stream'
    })
    const committed = await client.documents.commitUpload({
      params: { uploadId: upload.id },
      body: { checksum }
    })
    current = committed.document.currentRevisionId
    if (!current) throw new Error('The save left no revision')
    return current
  }

  /** Moves the whole history back in time, as if it were made that long ago. */
  async function age(milliseconds: number) {
    // Stored files are as old as the saves that wrote them.
    for (const table of ['documentVersion', 'documentRevision', 'storageObject'] as const) {
      const rows = await runtime.database.selectFrom(table).select(['id', 'createdAt']).execute()
      for (const row of rows) {
        await runtime.database
          .updateTable(table)
          .set({ createdAt: new Date(row.createdAt.getTime() - milliseconds) })
          .where('id', '=', row.id)
          .execute()
      }
    }
  }

  async function history() {
    return api.versions.list({ params: { documentId }, query: {} })
  }

  return {
    app,
    runtime,
    restoredDocuments,
    announcements,
    objects,
    policy,
    api,
    workspaceId: workspace.workspace.id,
    documentId,
    save,
    age,
    history,
    openSession: (actor: CloudActor) => contractClient(session(async () => actor)),
    current: () => current
  }
}
