import type { CloudAPIEnvironment } from '#cloud/server/api'
import { userIdText, type CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const uuidSchema = v.pipe(v.string(), v.uuid())
const lineSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160))
const optionsSchema = v.pipe(v.array(lineSchema), v.minLength(2), v.maxLength(12))
const commandSchema = v.variant('action', [
  v.strictObject({
    action: v.literal('start'),
    question: lineSchema,
    choices: optionsSchema,
    quota: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5)),
    seconds: v.pipe(v.number(), v.integer(), v.minValue(30), v.maxValue(7200)),
    previous: v.nullable(uuidSchema)
  }),
  v.strictObject({
    action: v.literal('vote'),
    id: uuidSchema,
    choice: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(11))
  }),
  v.strictObject({
    action: v.literal('delegate'),
    id: uuidSchema,
    control: uuidSchema,
    email: v.nullable(v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254), v.toLowerCase()))
  }),
  v.strictObject({ action: v.literal('stop'), id: uuidSchema })
])
/** One timed poll per document. Results are aggregates, and each voter sees only their own choices. */
export function sessionPoll(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/poll', documentParams, async (c) => {
    const documentId = c.req.valid('param').documentId
    if (!v.is(uuidSchema, documentId)) return c.notFound()
    c.header('Cache-Control', 'private, no-store')
    const userId = c.get('actor').userId
    const parsed =
      c.req.method === 'GET'
        ? null
        : v.safeParse(commandSchema, await c.req.json().catch(() => undefined))
    if (parsed && !parsed.success) return c.json({ error: 'Invalid command' }, 400)
    const op = parsed?.output
    return db.transaction().execute(async (tx) => {
      const access = await resolveDocumentAccess(tx, userId, documentId)
      if (!access) return c.notFound()
      const manage = access.permission === 'edit' && access.canManageSharing
      async function currentPoll() {
        if (op?.action === 'start') {
          if (!manage) return { failure: c.notFound() }
          if (op.quota > op.choices.length || new Set(op.choices).size !== op.choices.length)
            return { failure: c.json({ error: 'Invalid choices' }, 400) }
          await tx
            .selectFrom('document')
            .where('id', '=', documentId)
            .select('id')
            .forUpdate()
            .executeTakeFirstOrThrow()
        }
        let query = tx.selectFrom('sessionPoll').where('documentId', '=', documentId).selectAll()
        query = op ? query.forUpdate() : query.forShare()
        let poll = await query.executeTakeFirst()
        const now = Date.now()
        if (op?.action === 'start') {
          if ((poll?.id ?? null) !== op.previous || (poll && poll.expires.getTime() > now))
            return { failure: c.json({ error: 'Session changed' }, 409) }
          if (poll) {
            await archivePoll(tx, poll, now)
            await tx.deleteFrom('sessionPoll').where('id', '=', poll.id).execute()
          }
          poll = {
            id: crypto.randomUUID(),
            documentId,
            control: crypto.randomUUID(),
            presenter: null,
            question: op.question,
            choices: JSON.stringify(op.choices),
            quota: op.quota,
            expires: new Date(now + op.seconds * 1000)
          }
          await tx.insertInto('sessionPoll').values(poll).execute()
        }
        return { poll, now }
      }
      const current = await currentPoll()
      if (current.failure) return current.failure
      const { poll, now } = current
      if (!poll) return op ? c.notFound() : c.json({ manage, poll: null })
      if (op && op.action !== 'start' && op.id !== poll.id)
        return c.json({ error: 'Session changed' }, 409)
      if (op?.action === 'delegate') {
        const status = await delegate(tx, poll, userId, manage, op, now)
        if (status) return c.body(null, status)
      }
      const mayStop = poll.presenter === null ? manage : poll.presenter === userId
      if (op?.action === 'stop') {
        if (!mayStop) return c.notFound()
        if (poll.expires.getTime() > now) {
          poll.expires = new Date(now)
          await tx
            .updateTable('sessionPoll')
            .set({ expires: poll.expires })
            .where('id', '=', poll.id)
            .execute()
        }
      }
      const choices = v.parse(v.pipe(v.string(), v.parseJson(), optionsSchema), poll.choices)
      const mine = (
        await tx
          .selectFrom('sessionVote')
          .where('pollId', '=', poll.id)
          .where('account', '=', userId)
          .select('choice')
          .execute()
      ).map((v) => v.choice)
      if (op?.action === 'vote') {
        const failure = await vote(tx, poll, op.choice, choices.length, mine, userId, now)
        if (failure) return c.json({ error: failure }, 409)
      }
      return c.json(await summary())
      async function summary() {
        if (!poll) throw new Error('Missing poll')
        const live = await results(tx, poll, manage, choices, mine, now)
        if (!manage) return { ...live, mayStop }
        return {
          ...live,
          mayStop,
          control: poll.control ?? poll.id,
          delegated: poll.presenter !== null,
          history: await historyFor(tx, documentId)
        }
      }
    })
  })
  return app
}

async function vote(
  tx: Kysely<CloudDatabase>,
  poll: CloudDatabase['sessionPoll'],
  choice: number,
  count: number,
  mine: number[],
  userId: string,
  now: number
) {
  if (poll.expires.getTime() <= now || choice >= count) return 'Voting unavailable'
  if (mine.includes(choice)) return null
  if (mine.length >= poll.quota) return 'Quota reached'
  await tx.insertInto('sessionVote').values({ pollId: poll.id, account: userId, choice }).execute()
  mine.push(choice)
  return null
}
async function results(
  tx: Kysely<CloudDatabase>,
  poll: CloudDatabase['sessionPoll'],
  manage: boolean,
  choices: string[],
  mine: number[],
  now: number
) {
  const live = poll.expires.getTime() > now
  const counts = live
    ? []
    : await tx
        .selectFrom('sessionVote')
        .where('pollId', '=', poll.id)
        .select((eb) => ['choice', eb.fn.countAll().as('total')])
        .groupBy('choice')
        .execute()
  return {
    manage,
    poll: {
      id: poll.id,
      question: poll.question,
      choices,
      mine,
      quota: poll.quota,
      remaining: Math.max(0, Math.ceil((poll.expires.getTime() - now) / 1000)),
      totals: live
        ? []
        : choices.map((_, i) => Number(counts.find((c) => c.choice === i)?.total ?? 0))
    }
  }
}

// Replacing a session removes its ballots. Keep only the last twenty aggregate results.
async function archivePoll(
  tx: Kysely<CloudDatabase>,
  poll: CloudDatabase['sessionPoll'],
  now: number
) {
  const choices = v.parse(v.pipe(v.string(), v.parseJson(), optionsSchema), poll.choices)
  const {
    poll: { totals }
  } = await results(tx, poll, true, choices, [], now)
  await tx
    .insertInto('pollSummary')
    .values({
      id: poll.id,
      documentId: poll.documentId,
      question: poll.question,
      choices: poll.choices,
      totals: JSON.stringify(totals),
      endedAt: poll.expires
    })
    .execute()
  const expired = await tx
    .selectFrom('pollSummary')
    .where('documentId', '=', poll.documentId)
    .select('id')
    .orderBy('endedAt', 'desc')
    .orderBy('id', 'desc')
    .offset(20)
    .execute()
  if (expired.length)
    await tx
      .deleteFrom('pollSummary')
      .where('documentId', '=', poll.documentId)
      .where(
        'id',
        'in',
        expired.map((e) => e.id)
      )
      .execute()
}
async function historyFor(tx: Kysely<CloudDatabase>, documentId: string) {
  const rows = await tx
    .selectFrom('pollSummary')
    .where('documentId', '=', documentId)
    .orderBy('endedAt', 'desc')
    .orderBy('id', 'desc')
    .limit(20)
    .select(['id', 'question', 'choices', 'totals', 'endedAt'])
    .execute()
  return rows.map((row) => ({
    ...row,
    choices: v.parse(v.pipe(v.string(), v.parseJson(), optionsSchema), row.choices),
    totals: v.parse(v.pipe(v.string(), v.parseJson(), v.array(v.number())), row.totals)
  }))
}

async function delegate(
  tx: Kysely<CloudDatabase>,
  poll: CloudDatabase['sessionPoll'],
  user: string,
  manage: boolean,
  op: { control: string; email: string | null },
  now: number
) {
  if (!manage) return 404
  if ((poll.control ?? poll.id) !== op.control || poll.expires.getTime() <= now) return 409
  let presenter: string | null = null
  if (op.email) {
    const member = await tx
      .selectFrom('document')
      .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
      .innerJoin('user', (join) => join.onRef(userIdText, '=', 'workspaceMember.userId'))
      .select('user.id')
      .where('document.id', '=', poll.documentId)
      .where('user.email', '=', op.email)
      .where('user.emailVerified', '=', true)
      .where((eb) => eb.or([eb('user.banned', 'is', null), eb('user.banned', '=', false)]))
      .forShare()
      .executeTakeFirst()
    if (
      !member ||
      member.id === user ||
      !(await resolveDocumentAccess(tx, member.id, poll.documentId))
    )
      return 404
    presenter = member.id
  }
  poll.presenter = presenter
  poll.control = crypto.randomUUID()
  await tx
    .updateTable('sessionPoll')
    .set({ control: poll.control, presenter })
    .where('id', '=', poll.id)
    .execute()
  return null
}
