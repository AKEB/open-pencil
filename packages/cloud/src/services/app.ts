import {
  SERVICE_ERROR_STATUS,
  servicesTokenClaimsSchema,
  CLOUD_SERVICES_API_PATHS,
  CLOUD_SERVICES_TOKEN_AUDIENCE,
  usageQuerySchema,
  type ServiceError,
  type ServiceErrorCode,
  type ServicesTokenClaims
} from '#cloud/contract'
import { validatedQuery } from '#cloud/server/validation'
import { pick } from 'es-toolkit'
import { Hono, type Context } from 'hono'
import { bearerAuth } from 'hono/bearer-auth'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { MINUTE_MS } from '@open-pencil/std/timing'

import { permitsAttachments } from './attachments'
import { reserveBudget } from './budget'
import type { ServicesConfig } from './config'
import type { ServicesDatabase } from './db'
import { holdGeneration, type Hold } from './hold'
import { creditsFor, meteredUsage } from './metering'
import { ServicesUsageCursorError, createServicesUsageStore, spender } from './usage'

export type ServicesAppDependencies = {
  config: ServicesConfig
  database: Kysely<ServicesDatabase>
  /** Resolves Cloud's signing keys, normally `createRemoteJWKSet` on Cloud's JWKS. */
  keys: JWTVerifyGetKey
  /** Reaches the upstream model API. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  now?: () => Date
  /**
   * Keeps metering alive after the answer is returned, as Workers' `waitUntil` does. Node runs the
   * promise to completion on its own.
   */
  waitUntil?: (promise: Promise<unknown>) => void
  onBackgroundError?: (error: unknown) => void
  upstreamTimeoutMs?: number
}

type ServicesEnvironment = { Variables: { claims: ServicesTokenClaims } }

const chatRequestSchema = v.looseObject({
  model: v.pipe(v.string(), v.minLength(1)),
  stream: v.optional(v.boolean())
})
const chatRequestBodySchema = v.pipe(v.string(), v.parseJson(), chatRequestSchema)

/**
 * The chat completion fields sent upstream. Routing and extension fields, such as OpenRouter's
 * `models` fallbacks, `provider`, and `plugins`, are dropped, so the relay's key runs only the
 * catalog model it charges for.
 */
const FORWARDED_FIELDS = [
  'model',
  'messages',
  'stream',
  'max_tokens',
  'max_completion_tokens',
  'temperature',
  'top_p',
  'frequency_penalty',
  'presence_penalty',
  'stop',
  'seed',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
  'response_format',
  'reasoning_effort',
  'reasoning'
] as const

/** How long an upstream answer may take in all, streamed or not, so a stalled one cannot hold a request slot forever. */
const DEFAULT_UPSTREAM_TIMEOUT_MS = 10 * MINUTE_MS

function aiError(
  context: Context,
  code: ServiceErrorCode,
  details: Omit<ServiceError['error'], 'code'> = {}
) {
  return context.json({ error: { code, ...details } }, SERVICE_ERROR_STATUS[code])
}

/**
 * Counts each account's model requests in flight, within one process: its workspaces spend the
 * same credits, so they share one limit.
 */
function concurrencyLimiter(maximum: number) {
  const inFlight = new Map<string, number>()
  return {
    acquire(accountId: string): (() => void) | null {
      const count = inFlight.get(accountId) ?? 0
      if (count >= maximum) return null
      inFlight.set(accountId, count + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        const remaining = (inFlight.get(accountId) ?? 1) - 1
        if (remaining > 0) inFlight.set(accountId, remaining)
        else inFlight.delete(accountId)
      }
    }
  }
}

/**
 * The reference AI service: it verifies Cloud-signed tokens, proxies chat completions to one
 * OpenAI-compatible upstream with one key, and holds each workspace to its monthly allowance.
 * Strict per-call budgets reserve a ceiling first. Otherwise a single request may cost more
 * than the remaining balance. When the operator
 * sets a monthly cap, workspaces of the same account take turns across all workers.
 * `/health` answers without a token, for uptime checks; it says nothing about the upstream.
 */
export function createServicesApp(services: ServicesAppDependencies) {
  const { config } = services
  const upstreamFetch = services.fetch ?? ((input, init) => fetch(input, init))
  const now = services.now ?? (() => new Date())
  const usage = createServicesUsageStore(services.database)
  function allowance(claim: number | null) {
    const cap = config.monthlyCreditCap
    return cap === undefined ? claim : Math.min(claim ?? cap, cap)
  }
  const serializeCharges =
    config.monthlyCreditCap !== undefined || config.maximumRequestCredits !== undefined
  async function rejectGeneration(hold: Hold, ok: boolean, release: () => Promise<void>) {
    try {
      if (!ok) await hold?.refund()
      else if (hold) reportBackgroundError(new Error('Missing body. Reservation retained.'))
    } finally {
      await release()
    }
  }
  const models = new Map(config.catalog.models.map((model) => [model.id, model]))
  const limiter = concurrencyLimiter(config.maximumConcurrentRequests)
  const allowedOrigins = new Set(config.allowedOrigins)
  const reportBackgroundError =
    services.onBackgroundError ??
    ((error: unknown) => console.error('[Services] Metering failed:', error))

  const unauthorized = { error: { code: 'unauthorized' as const } }
  const requireToken = bearerAuth<ServicesEnvironment>({
    async verifyToken(token, context) {
      try {
        const { payload } = await jwtVerify(token, services.keys, {
          issuer: config.cloudURL,
          audience: CLOUD_SERVICES_TOKEN_AUDIENCE,
          algorithms: ['ES256']
        })
        const claims = v.safeParse(servicesTokenClaimsSchema, payload)
        if (!claims.success) return false
        context.set('claims', claims.output)
        return true
      } catch {
        return false
      }
    },
    noAuthenticationHeader: { message: unauthorized },
    // A header that is not a bearer token is malformed, not a wrong token.
    invalidAuthenticationHeader: { message: { error: { code: 'invalid_request' as const } } },
    invalidToken: { message: unauthorized }
  })

  return new Hono<ServicesEnvironment>()
    .use(
      '*',
      cors({
        origin: (origin) => (allowedOrigins.has(origin) ? origin : null),
        allowMethods: ['GET', 'POST', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization'],
        maxAge: 600
      })
    )
    .get('/health', (context) => context.json({ status: 'ok' as const }))
    .use(`${CLOUD_SERVICES_API_PATHS.base}/*`, requireToken)
    .get(CLOUD_SERVICES_API_PATHS.catalog, (context) => context.json(config.catalog))
    .get(CLOUD_SERVICES_API_PATHS.wallet, async (context) => {
      const claims = context.get('claims')
      return context.json(
        await usage.wallet(spender(claims), allowance(claims.monthlyCreditAllowance), now())
      )
    })
    .get(CLOUD_SERVICES_API_PATHS.usage, validatedQuery(usageQuerySchema), async (context) => {
      try {
        return context.json(
          await usage.page(context.get('claims').workspaceId, context.req.valid('query').cursor)
        )
      } catch (error) {
        if (error instanceof ServicesUsageCursorError) {
          return context.json({ error: { code: 'invalid_request' as const } }, 400)
        }
        throw error
      }
    })
    .post(
      CLOUD_SERVICES_API_PATHS.chatCompletions,
      // Counted as it streams in, so a body without Content-Length is bounded too.
      bodyLimit({
        maxSize: config.maximumRequestBytes,
        onError: (context) => context.json({ error: { code: 'invalid_request' as const } }, 413)
      }),
      async (context) => {
        const claims = context.get('claims')
        const parsed = v.safeParse(chatRequestBodySchema, await context.req.text())
        if (!parsed.success)
          return context.json({ error: { code: 'invalid_request' as const } }, 400)
        const request = pick(parsed.output, FORWARDED_FIELDS)
        if (!permitsAttachments(request.messages, config))
          return context.json({ error: { code: 'invalid_request' as const } }, 400)
        const model = models.get(request.model)
        if (!model) return aiError(context, 'model_not_allowed')
        const account = spender(claims)
        const timeout = services.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS
        const claimedAt = now()
        const unlock = !serializeCharges
          ? undefined
          : await reserveBudget(services.database, account.accountId, claimedAt, timeout)
        if (unlock === null) return aiError(context, 'rate_limited')
        let free: (() => void) | undefined
        const release = async () => {
          free?.()
          if (unlock) await unlock().catch(reportBackgroundError)
        }
        const streamed = request.stream === true
        const cap = config.maximumRequestCredits
        let upstream: Response
        let hold: Hold = null
        let requestId: string | undefined
        try {
          const wallet = await usage.wallet(
            account,
            allowance(claims.monthlyCreditAllowance),
            claimedAt
          )
          if (wallet.balance === 0) {
            await release()
            return aiError(context, 'insufficient_credits', {
              resetsAt: wallet.buckets[0]?.expiresAt ?? undefined
            })
          }
          const slot = limiter.acquire(account.accountId)
          if (!slot) {
            await release()
            return aiError(context, 'rate_limited')
          }
          free = slot
          const prepare = async () => {
            if (cap === undefined) return true
            hold = await holdGeneration(
              services.database,
              claims,
              model,
              request,
              Math.min(wallet.balance ?? cap, cap),
              claimedAt
            )
            if (hold) requestId = hold.id
            return !!hold
          }
          if (!(await prepare())) {
            await release()
            return aiError(context, 'insufficient_credits')
          }
          upstream = await upstreamFetch(`${config.upstreamURL}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(requestId ? { 'X-Client-Request-Id': requestId } : {}),
              Authorization: `Bearer ${config.upstreamKey}`
            },
            body: JSON.stringify(
              streamed ? { ...request, stream_options: { include_usage: true } } : request
            ),
            // Aborting also errors a stream in progress, so metering ends and frees the slot.
            signal: AbortSignal.timeout(timeout)
          })
        } catch (error) {
          await release()
          throw error
        }
        const headers = new Headers()
        const contentType = upstream.headers.get('Content-Type')
        if (contentType) headers.set('Content-Type', contentType)
        if (streamed) headers.set('Cache-Control', 'no-cache')
        if (!upstream.ok || !upstream.body) {
          await rejectGeneration(hold, upstream.ok, release)
          return new Response(upstream.body, { status: upstream.status, headers })
        }

        // The metering branch reads to the end even if the editor disconnects, so the request is
        // still charged for what the upstream generated.
        const [answer, metered] = upstream.body.tee()
        const settle = async () => {
          const tokens = await meteredUsage(metered, streamed)
          if (hold) {
            if (!tokens) throw new Error('Missing usage. Reservation retained for reconciliation.')
            return hold.settle(tokens)
          }
          if (!tokens)
            throw new Error(`The upstream reported no usage for ${model.id}; not charged`)
          await usage.record({
            id: crypto.randomUUID(),
            workspaceId: claims.workspaceId,
            accountId: claims.accountId,
            userId: claims.sub,
            modelId: model.id,
            inputTokens: tokens.inputTokens,
            outputTokens: tokens.outputTokens,
            credits: creditsFor(model, tokens),
            createdAt: unlock ? claimedAt : now()
          })
        }
        const settled = (async () => {
          try {
            await settle()
          } catch (error) {
            reportBackgroundError(error)
          } finally {
            await release()
          }
        })()
        services.waitUntil?.(settled)
        // The answer ends once its charge is recorded, so a wallet read after it includes the charge.
        const charged = answer.pipeThrough(new TransformStream({ flush: () => settled }))
        return new Response(charged, { status: upstream.status, headers })
      }
    )
}

export type ServicesApp = ReturnType<typeof createServicesApp>
