import { afterEach, describe, expect, test } from 'bun:test'

import { responseJSON } from '#cloud-tests/helpers/response'
import { usagePageSchema } from '#cloud/contract'

import { MODEL, relay, closeRelays } from './relay'

afterEach(closeRelays)
describe('Monthly account spending', () => {
  test('two teams cannot spend the last company credit simultaneously, even with four available request slots', async () => {
    let finish: (() => void) | undefined
    let attempts = 0
    const context = await relay(
      () => {
        attempts++
        if (attempts === 1) return new Response(null, { status: 503 })
        if (attempts > 2)
          return Response.json({ usage: { prompt_tokens: 1, completion_tokens: 1 } })
        return new Response(
          new ReadableStream({
            start(controller) {
              finish = () => {
                controller.enqueue(
                  new TextEncoder().encode('{"usage":{"prompt_tokens":1,"completion_tokens":1}}')
                )
                controller.close()
              }
            }
          })
        )
      },
      { cap: 1 }
    )
    const a = await context.token()
    const b = await context.token({ workspaceId: crypto.randomUUID() })
    const other = await context.token({ accountId: 'owner-2', workspaceId: crypto.randomUUID() })
    const submit = (token: string) => context.complete(token, { model: MODEL })
    expect((await submit(a)).status).toBe(503)
    const first = await submit(b)
    try {
      expect(first.status).toBe(200)
      expect((await submit(a)).status).toBe(429)
      expect(context.calls).toHaveLength(2)
      expect((await submit(other)).status).toBe(200)
    } finally {
      finish?.()
      await first.text()
    }
    await Promise.all(context.settled)
    expect((await submit(a)).status).toBe(402)
    const report = async (token: string) =>
      responseJSON(
        await context.client.v1.usage.$get({ query: {} }, context.auth(token)),
        usagePageSchema
      )
    expect((await report(a)).entries).toHaveLength(0)
    expect((await report(b)).entries.map((row) => row.credits)).toEqual([1])
    expect(context.backgroundErrors).toEqual([])
  })

  test('a generation finishing after midnight is charged to the month it started, and the new month has its own allowance', async () => {
    let now = new Date('2026-10-31T23:59:59Z')
    const context = await relay(
      () => {
        now = new Date('2026-11-01T00:00:01Z')
        return Response.json({ usage: { prompt_tokens: 10, completion_tokens: 10 } })
      },
      { cap: 1, clock: () => now }
    )
    const user = await context.token()
    const submit = () => context.complete(user, { model: MODEL })
    const response = await submit()
    expect(response.status).toBe(200)
    await response.text()
    const attempts = await Promise.all([submit(), submit()])
    await Promise.all(attempts.map((item) => item.text()))
    expect(attempts.filter((item) => item.status === 200)).toHaveLength(1)
    expect(attempts.filter((item) => [402, 429].includes(item.status))).toHaveLength(1)
    expect(context.calls).toHaveLength(2)
    expect((await submit()).status).toBe(402)
    const report = await responseJSON(
      await context.client.v1.usage.$get({ query: {} }, context.auth(user)),
      usagePageSchema
    )
    expect(
      report.entries.map((row) => [row.credits, new Date(row.createdAt).getUTCMonth()])
    ).toEqual([
      [1, 10],
      [1, 9]
    ])
  })
})

test('two employees share an allowance. Failed calls free the hold, missing usage keeps a visible reservation across UTC midnight and oversize output never reaches the model', async () => {
  let now = new Date('2026-12-31T23:59:55Z'),
    calls = 0
  const provider = () => {
    calls++
    if (calls === 1) return new Response(null, { status: 503 })
    if (calls === 3) return Response.json({ choices: [] })
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 60 } })
  }
  const ctx = await relay(provider, { cap: 3004, perRequest: 3003, clock: () => now })
  const alice = await ctx.token({ userId: 'alice', monthlyCreditAllowance: 5000 })
  const bob = await ctx.token({ userId: 'bob', monthlyCreditAllowance: 5000 })
  const call = async (user: string, options = {}) => {
    const res = await ctx.complete(user, {
      model: MODEL,
      messages: [{ role: 'user', content: 'Design' }],
      ...options
    })
    await res.text()
    return res.status
  }
  expect(await call(alice, { max_tokens: 900000 })).toBe(402)
  expect(ctx.calls).toHaveLength(0)
  expect(await call(alice)).toBe(503)
  expect(await call(alice, { max_tokens: 100 })).toBe(200)
  expect(await call(bob)).toBe(200)
  expect(ctx.calls[2]?.body.max_completion_tokens).toBe(133)
  expect(await call(alice)).toBe(402)
  expect(ctx.backgroundErrors).toHaveLength(1)
  now = new Date('2027-01-01T00:00:01Z')
  expect(await call(bob)).toBe(200)
  const entries = (
    await responseJSON(
      await ctx.client.v1.usage.$get({ query: {} }, ctx.auth(alice)),
      usagePageSchema
    )
  ).entries
  expect(entries).toHaveLength(3)
  expect(entries).toContainEqual(
    expect.objectContaining({ userId: 'alice', credits: 2, inputTokens: 100, outputTokens: 60 })
  )
  expect(entries).toContainEqual(
    expect.objectContaining({
      userId: 'bob',
      credits: 3002,
      pending: true,
      createdAt: '2026-12-31T23:59:55.000Z'
    })
  )
  expect(entries).toContainEqual(
    expect.objectContaining({ userId: 'bob', credits: 2, createdAt: '2027-01-01T00:00:01.000Z' })
  )
})

test('two operators can submit the same missing monthly invoice at most once and cannot settle another account', async () => {
  const { reconcileUsage } = await import('#cloud/services/reconcile')
  const ctx = await relay(() => Response.json({ choices: [] }), {
    cap: 9000,
    perRequest: 3003,
    clock: () => new Date('2020-01-01')
  })
  const user = await ctx.token({ accountId: 'shop', monthlyCreditAllowance: 9000 })
  for (let i = 0; i < 2; i++)
    await (await ctx.complete(user, { model: MODEL, max_tokens: 60 })).text()
  const [a, b] = await ctx.database.selectFrom('servicesUsage').selectAll().execute()
  if (!a || !b) throw new Error('Expected two held invoices')
  const bill = {
    accountId: 'shop',
    id: a.id,
    modelId: MODEL,
    inputTokens: 100,
    outputTokens: 60,
    billedCredits: 2,
    receipt: 'invoice-2020/001'
  }
  const post = (line: unknown) => reconcileUsage(ctx.database, line, true)
  await expect(post({ ...bill, billedCredits: 1 })).rejects.toThrow(/quoted rates/)
  await expect(post({ ...bill, accountId: 'wrong' })).rejects.toThrow()
  // The credit total still fits, but the employee ordered at most sixty output tokens.
  await expect(post({ ...bill, outputTokens: 61 })).rejects.toThrow(/exceeds contract/)
  await expect(post({ ...bill, outputTokens: 999999 })).rejects.toThrow()
  expect(await reconcileUsage(ctx.database, bill)).toMatchObject({ status: 'preview', credits: 2 })
  expect((await Promise.all([post(bill), post(bill)])).map((x) => x.status).sort()).toEqual([
    'settled',
    'unchanged'
  ])
  await expect(post({ ...bill, billedCredits: 3 })).rejects.toThrow(/Already settled/)
  await expect(post({ ...bill, id: b.id })).rejects.toThrow()
  await expect(post({ ...bill, inputTokens: 200 })).rejects.toThrow()
  expect(
    await ctx.database
      .selectFrom('servicesUsage')
      .select('id')
      .where('pending', '=', true)
      .execute()
  ).toEqual([{ id: b.id }])
})
