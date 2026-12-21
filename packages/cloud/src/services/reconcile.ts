import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { MINUTE_MS } from '@open-pencil/std/timing'

import type { ServicesDatabase } from './db'

const tokensSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2147483647))
const statementSchema = v.strictObject({
  id: v.pipe(v.string(), v.uuid()),
  receipt: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_.:/-]{1,160}$/)),
  accountId: v.pipe(v.string(), v.nonEmpty()),
  modelId: v.pipe(v.string(), v.nonEmpty()),
  inputTokens: tokensSchema,
  outputTokens: tokensSchema,
  billedCredits: v.optional(tokensSchema)
})

function matchesBilledCredits(billed: number | undefined, credits: number) {
  return billed === undefined || billed === credits
}

// Operator only. One provider line settles one hold, even across competing workers.
// Use the rates at the time of the request, never today's catalog.
export async function reconcileUsage(db: Kysely<ServicesDatabase>, value: unknown, apply = false) {
  const line = v.parse(statementSchema, value)
  return db.transaction().execute(async (tx) => {
    const row = await tx
      .selectFrom('servicesUsage')
      .selectAll()
      .where('id', '=', line.id)
      .where('accountId', '=', line.accountId)
      .where('modelId', '=', line.modelId)
      .forUpdate()
      .executeTakeFirstOrThrow()
    if (!row.pending) {
      if (
        row.receipt === line.receipt &&
        matchesBilledCredits(line.billedCredits, row.credits) &&
        row.inputTokens === line.inputTokens &&
        row.outputTokens === line.outputTokens
      )
        return { status: 'unchanged', credits: row.credits }
      throw new Error('Already settled')
    }
    if (
      Date.now() - row.createdAt.getTime() < 15 * MINUTE_MS ||
      row.quotedInput === null ||
      row.quotedOutput === null
    )
      throw new Error('Active or unpriced request')
    if (
      (row.inputLimit !== null && line.inputTokens > row.inputLimit) ||
      (row.outputLimit !== null && line.outputTokens > row.outputLimit)
    )
      throw new Error('Invoice exceeds contract')
    const units = row.quotedInput * line.inputTokens + row.quotedOutput * line.outputTokens
    const credits = Math.ceil(units / 1_000_000)
    if (!matchesBilledCredits(line.billedCredits, credits))
      throw new Error('Invoice does not match quoted rates')
    if (!Number.isSafeInteger(units) || credits > row.credits)
      throw new Error('Invoice exceeds contract')
    if (
      await tx
        .selectFrom('servicesUsage')
        .select('id')
        .where('receipt', '=', line.receipt)
        .executeTakeFirst()
    )
      throw new Error('Duplicate receipt')
    if (apply)
      await tx
        .updateTable('servicesUsage')
        .set({
          receipt: line.receipt,
          credits,
          pending: false,
          inputTokens: line.inputTokens,
          outputTokens: line.outputTokens,
          reconciledAt: new Date()
        })
        .where('id', '=', line.id)
        .where('pending', '=', true)
        .returning('id')
        .executeTakeFirstOrThrow()
    return { status: apply ? 'settled' : 'preview', credits, released: row.credits - credits }
  })
}
