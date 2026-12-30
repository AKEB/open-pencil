import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import type { BetterAuthOptions } from 'better-auth'

import type { AuthenticationEmailService } from './email'
import type { ProxyIdentity } from './schema'

export type CloudAuthRuntimeOptions = {
  fetchClientMetadata?: ClientMetadataResourceFetch
  proxySSO?: boolean
  onProxyCreated?: (userId: string, identity: ProxyIdentity) => Promise<void>
  idleSeconds?: number
  email?: AuthenticationEmailService
  runInBackground?: (promise: Promise<unknown>) => void
  /**
   * Whether Better Auth checks the database schema when it starts, off unless asked for. The check
   * runs in the background and nothing waits for it, so an adapter made briefly, as for one
   * request, for migrating, or in a test, would leave it querying a database being closed;
   * `migrateCloudDatabase` has already checked the recorded version. A server's long-lived
   * adapter turns it on.
   */
  validateSchema?: boolean
}

// Keep the normal cookie lifetime. Server lookups can renew a database session
// without sending a replacement cookie back through the API response.
export function idleHooks(seconds?: number): BetterAuthOptions['databaseHooks'] {
  if (!seconds) return {}
  const cap = (expiresAt: Date) =>
    new Date(Math.min(expiresAt.getTime(), Date.now() + seconds * 1000))
  return {
    session: {
      create: { before: async (data) => ({ data: { ...data, expiresAt: cap(data.expiresAt) } }) },
      update: {
        before: async (data) => ({
          data: data.expiresAt ? { ...data, expiresAt: cap(data.expiresAt) } : data
        })
      }
    }
  }
}
