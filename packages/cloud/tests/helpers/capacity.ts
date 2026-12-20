import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import {
  createCollaborationRelay,
  createDefaultCloudPolicy,
  relayDocumentLookups,
  createCollaborationStateStore,
  createCollaborationTicketService,
  createDocumentSharingService
} from '#cloud/server'
export const authSecret = 'collaboration-test-secret-at-least-32-characters'
export const relayURL = 'wss://cloud.example.com/api/collaboration/relay'

export async function seed() {
  const runtime = await createCloudTestDatabase()
  const workspaceId = crypto.randomUUID()
  const documentId = crypto.randomUUID()
  await runtime.database
    .insertInto('workspace')
    .values({
      id: workspaceId,
      name: 'Design',
      slug: `design-${workspaceId}`,
      createdBy: 'owner',
      ownerId: 'owner'
    })
    .execute()
  await runtime.database
    .insertInto('workspaceMember')
    .values([
      { workspaceId, userId: 'owner', role: 'admin' },
      { workspaceId, userId: 'viewer', role: 'viewer' }
    ])
    .execute()
  await runtime.database
    .insertInto('document')
    .values({ id: documentId, workspaceId, name: 'Homepage', createdBy: 'owner' })
    .execute()
  const tickets = createCollaborationTicketService({
    database: runtime.database,
    sharing: createDocumentSharingService(runtime.database),
    authSecret,
    relayURL
  })
  const store = createCollaborationStateStore(runtime.database, createMemoryObjectStore().store)
  const relay = (policy = createDefaultCloudPolicy(), capacity = 100) =>
    createCollaborationRelay({
      authSecret,
      store,
      maximumMessageBytes: 1_048_576,
      maximumConnectionsPerRoom: capacity,
      ...relayDocumentLookups(runtime.database, policy, 'self-hosted'),
      persistDelayMs: 0
    })
  return { runtime, workspaceId, documentId, tickets, store, relay }
}
