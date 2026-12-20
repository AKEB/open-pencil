import { CLOUD_SERVICES_API_PATHS, CLOUD_SERVICES_TOKEN_AUDIENCE } from '#cloud/contract'
import {
  createServicesApp,
  createServicesDatabase,
  migrateServicesDatabase,
  parseServicesConfig,
  type ServicesConfigInput
} from '#cloud/services'
import { PGlite } from '@electric-sql/pglite'
import { testClient } from 'hono/testing'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { InsertQueryNode, type KyselyPlugin, type QueryId } from 'kysely'
import { PGliteDialect } from 'kysely-pglite-dialect'
import * as v from 'valibot'

const CLOUD = 'https://cloud.example.com'
export const APP = 'https://app.example.com'
export const MODEL = 'anthropic/claude-sonnet-5-5'
const NOW = new Date('2026-10-21T12:00:00Z')

const configInput: ServicesConfigInput = {
  schema_version: 1,
  relay: { cloud_url: CLOUD, allowed_origins: [APP], max_concurrent_requests: 1 },
  upstream: { base_url: 'https://upstream.example.com/api/v1' },
  catalog: {
    default_model: MODEL,
    models: [
      {
        id: MODEL,
        label: 'Claude Sonnet 5.5',
        credits_per_million_input_tokens: 3000,
        credits_per_million_output_tokens: 15000,
        context_tokens: 1_000_000
      }
    ]
  }
}

type UpstreamCall = {
  url: string
  authorization: string | null
  body: { [key: string]: unknown }
  signal: AbortSignal | null | undefined
}

const closers: (() => Promise<void>)[] = []
export async function closeRelays() {
  for (const close of closers.splice(0)) await close()
}
/** Holds every insert's result until `gate` resolves, so a test decides when a charge is recorded. */
function holdInserts(gate: Promise<void>): KyselyPlugin {
  const inserts = new Set<QueryId>()
  return {
    transformQuery({ node, queryId }) {
      if (InsertQueryNode.is(node)) inserts.add(queryId)
      return node
    },
    async transformResult({ result, queryId }) {
      if (inserts.delete(queryId)) await gate
      return result
    }
  }
}

export async function relay(
  upstream: (call: UpstreamCall) => Response = () => Response.json({}),
  options: {
    clock?: () => Date
    cap?: number
    perRequest?: number
    blockAttachments?: boolean
    inlineBytes?: number
    upstreamTimeoutMs?: number
    maxRequestBytes?: number
    chargeGate?: Promise<void>
  } = {}
) {
  const pglite = await PGlite.create({ dataDir: 'memory://' })
  const database = createServicesDatabase(new PGliteDialect(pglite))
  closers.push(() => database.destroy())
  await migrateServicesDatabase(database)

  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'cloud' }] })
  const calls: UpstreamCall[] = []
  const settled: Promise<unknown>[] = []
  const backgroundErrors: unknown[] = []
  const app = createServicesApp({
    config: parseServicesConfig(
      {
        ...configInput,
        relay: {
          ...configInput.relay,
          max_concurrent_requests: options.cap === undefined ? 1 : 4,
          monthly_credit_cap: options.cap,
          maximum_request_credits: options.perRequest,
          block_attachments: options.blockAttachments,
          max_inline_attachment_bytes: options.inlineBytes,
          max_request_bytes: options.maxRequestBytes
        }
      },
      {
        DATABASE_URL: 'postgresql://unused',
        OPENPENCIL_SERVICES_UPSTREAM_KEY: 'upstream-key'
      }
    ),
    database: options.chargeGate ? database.withPlugin(holdInserts(options.chargeGate)) : database,
    keys,
    now: options.clock ?? (() => NOW),
    upstreamTimeoutMs: options.upstreamTimeoutMs,
    waitUntil: (promise) => settled.push(promise),
    onBackgroundError: (error) => backgroundErrors.push(error),
    fetch: async (input, init) => {
      const call = {
        url: input,
        authorization: new Headers(init.headers).get('Authorization'),
        body: v.parse(v.pipe(v.string(), v.parseJson(), v.looseObject({})), init.body),
        signal: init.signal
      }
      calls.push(call)
      return upstream(call)
    }
  })

  const workspaceId = crypto.randomUUID()
  async function token(
    claims: {
      userId?: string
      monthlyCreditAllowance?: number | null
      workspaceId?: string
      /** Null for a token from a Cloud before account plans, which names no account. */
      accountId?: string | null
    } = {},
    options: { issuer?: string; signingKey?: CryptoKey } = {}
  ) {
    return new SignJWT({
      workspaceId: claims.workspaceId ?? workspaceId,
      ...(claims.accountId === null ? {} : { accountId: claims.accountId ?? 'owner-1' }),
      monthlyCreditAllowance:
        claims.monthlyCreditAllowance === undefined ? 1000 : claims.monthlyCreditAllowance
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'cloud' })
      .setIssuer(options.issuer ?? CLOUD)
      .setAudience(CLOUD_SERVICES_TOKEN_AUDIENCE)
      .setSubject(claims.userId ?? 'user-1')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(options.signingKey ?? privateKey)
  }
  const client = testClient(app)
  const auth = (bearer: string) => ({ headers: { Authorization: `Bearer ${bearer}` } })
  // The completions route reads its raw body, so it is sent untyped.
  const complete = async (bearer: string, body: Record<string, unknown> | ReadableStream) =>
    app.request(CLOUD_SERVICES_API_PATHS.chatCompletions, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: body instanceof ReadableStream ? body : JSON.stringify(body)
    })
  return {
    app,
    calls,
    settled,
    backgroundErrors,
    token,
    client,
    auth,
    complete,
    workspaceId,
    database
  }
}
