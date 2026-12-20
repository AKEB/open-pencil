import type { ChatModel, ServicesTokenClaims } from '#cloud/contract'
import type { Kysely } from 'kysely'

import type { ServicesDatabase } from './db'
import { creditsFor, type TokenUsage } from './metering'

export type Hold = Awaited<ReturnType<typeof holdGeneration>>

// A deliberately conservative bound, including images, hidden system messages and
// tools: the provider can consume the entire advertised input window. One
// completion only (the relay does not forward n or best_of).
export async function holdGeneration(
  db: Kysely<ServicesDatabase>,
  claims: ServicesTokenClaims,
  model: ChatModel,
  request: Record<string, unknown>,
  limit: number,
  createdAt: Date
) {
  const input = model.contextTokens
  const rate = model.creditsPerMillionOutputTokens
  const remaining = limit * 1_000_000 - input * model.creditsPerMillionInputTokens
  if (!Number.isSafeInteger(remaining) || remaining < 0) return null
  const max = rate ? Math.min(input, Math.floor(remaining / rate)) : input
  const requested = request.max_completion_tokens ?? request.max_tokens ?? max
  if (
    typeof requested !== 'number' ||
    !Number.isSafeInteger(requested) ||
    requested < 1 ||
    requested > max
  )
    return null
  if (request.max_tokens !== undefined && request.max_completion_tokens !== undefined) return null
  if (request.max_tokens === undefined) request.max_completion_tokens = requested
  else request.max_tokens = requested
  const reserved = creditsFor(model, { inputTokens: input, outputTokens: requested })
  const id = crypto.randomUUID()
  await db
    .insertInto('servicesUsage')
    .values({
      id,
      createdAt,
      accountId: claims.accountId,
      workspaceId: claims.workspaceId,
      userId: claims.sub,
      modelId: model.id,
      inputTokens: 0,
      outputTokens: 0,
      credits: reserved,
      inputLimit: input,
      outputLimit: requested,
      quotedInput: model.creditsPerMillionInputTokens,
      quotedOutput: model.creditsPerMillionOutputTokens,
      pending: true
    })
    .execute()
  return {
    id,
    async refund() {
      await db
        .deleteFrom('servicesUsage')
        .where('id', '=', id)
        .where('pending', '=', true)
        .execute()
    },
    async settle(tokens: TokenUsage) {
      const credits = creditsFor(model, tokens)
      if (tokens.inputTokens > input || tokens.outputTokens > requested || credits > reserved)
        throw new Error(
          'Reported usage exceeds the provider contract. Reservation retained for reconciliation.'
        )
      await db
        .updateTable('servicesUsage')
        .set({ ...tokens, credits, pending: false })
        .where('id', '=', id)
        .where('pending', '=', true)
        .returning('id')
        .executeTakeFirstOrThrow()
    }
  }
}
