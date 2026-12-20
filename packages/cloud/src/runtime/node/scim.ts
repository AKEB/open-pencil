import { resolveTxt } from 'node:dns/promises'

import {
  accountDirectory,
  managedTeams,
  DirectoryMissingError,
  DirectoryConflictError,
  InvalidChangeError
} from '#cloud/server/auth/directory'
import type { CloudDatabase } from '#cloud/server/db'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { claimDomain } from './domain-claim'
import { checkOperatorKey } from './operator-key'

const messages = 'urn:ietf:params:scim:api:messages:2.0:'
const media = 'application/scim+json'
const uuidSchema = v.pipe(v.string(), v.uuid())
const patchSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.strictObject({
    schemas: v.pipe(v.array(v.string()), v.includes(messages + 'PatchOp')),
    Operations: v.pipe(
      v.array(
        v.strictObject({
          op: v.pipe(v.string(), v.toLowerCase()),
          path: v.string(),
          value: v.optional(v.unknown())
        })
      ),
      v.minLength(1),
      v.maxLength(2)
    )
  })
)
function errorResponse(status: number) {
  return new Response(JSON.stringify({ schemas: [messages + 'Error'], status: String(status) }), {
    status,
    headers: { 'Content-Type': media, 'Cache-Control': 'no-store' }
  })
}
function result(data: unknown) {
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': media, 'Cache-Control': 'no-store' }
  })
}
function userUpdate(input: v.InferOutput<typeof patchSchema>) {
  const update: { active?: boolean; roles?: string[] } = {}
  for (const { op, path, value } of input.Operations) {
    if (op !== 'replace') throw new InvalidChangeError()
    if (path === 'active' && update.active === undefined)
      update.active = v.parse(v.boolean(), value)
    else if (path === 'roles' && !update.roles)
      update.roles = v
        .parse(v.pipe(v.array(v.strictObject({ value: v.string() })), v.maxLength(100)), value)
        .map((item) => item.value)
    else throw new InvalidChangeError()
  }
  return update
}
export function scimDirectory(
  database: Kysely<CloudDatabase>,
  mapping: unknown,
  domains: string[],
  readSecret: () => Promise<string>,
  resolve: (name: string) => Promise<string[][]> = resolveTxt
) {
  const rules = managedTeams(mapping)
  const directory = accountDirectory(database, rules, domains)
  const app = new Hono().basePath('/scim/v2')
  app.use('*', async (c, next) => {
    const status = await checkOperatorKey(readSecret, c.req.header('authorization'))
    if (status !== 200) return errorResponse(status)
    if (
      c.req.method === 'PATCH' &&
      !/^application\/(scim\+)?json(?:;|$)/i.test(c.req.header('content-type') ?? '')
    )
      return errorResponse(415)
    return next()
  })
  app.use('*', bodyLimit({ maxSize: 65536, onError: () => errorResponse(413) }))
  app.onError((err) => {
    if (err instanceof DirectoryMissingError) return errorResponse(404)
    if (err instanceof DirectoryConflictError) return errorResponse(409)
    if (err instanceof InvalidChangeError || v.isValiError(err)) return errorResponse(400)
    return errorResponse(503)
  })
  app.notFound(() => errorResponse(404))
  app.post('/DomainClaims', async (c) => {
    if (!c.req.header('content-type')?.startsWith('application/json')) return errorResponse(415)
    const input: unknown = await c.req.json().catch(() => null)
    return result(
      await claimDomain(
        database,
        input,
        domains,
        rules.map((rule) => rule.workspaceId),
        resolve
      )
    )
  })
  app.get('/Users', async (c) => {
    const login = /^userName eq "([a-z0-9][a-z0-9_.@-]{0,127})"$/i
      .exec(c.req.query('filter') ?? '')?.[1]
      ?.toLowerCase()
    if (!login) return errorResponse(400)
    const resources = []
    try {
      resources.push(await directory.read({ login }))
    } catch (error) {
      if (!(error instanceof DirectoryMissingError)) throw error
    }
    return result({
      schemas: [messages + 'ListResponse'],
      totalResults: resources.length,
      startIndex: 1,
      itemsPerPage: resources.length,
      Resources: resources
    })
  })
  app.get('/Users/:id', async (c) =>
    result(await directory.read({ id: v.parse(uuidSchema, c.req.param('id')) }))
  )
  app.get('/Groups/:id', async (c) =>
    result(await directory.group(v.parse(uuidSchema, c.req.param('id'))))
  )
  app.patch('/Users/:id', async (c) => {
    const id = v.parse(uuidSchema, c.req.param('id'))
    const change = userUpdate(v.parse(patchSchema, await c.req.text()))
    await directory.change([id], change)
    return c.body(null, 204)
  })
  app.patch('/Groups/:id', async (c) => {
    const rule = rules.find((r) => r.workspaceId === c.req.param('id'))
    if (!rule) return errorResponse(404)
    const { Operations } = v.parse(patchSchema, await c.req.text())
    const operation = Operations.at(0)
    if (Operations.length !== 1 || !operation || !['add', 'remove'].includes(operation.op))
      return errorResponse(400)
    const { op, path, value } = operation
    const member =
      op === 'remove' && value === undefined
        ? /^members\[value eq "([^"]+)"\]$/i.exec(path)?.[1]
        : undefined
    if (!member && path !== 'members') return errorResponse(400)
    const ids = member
      ? [v.parse(uuidSchema, member)]
      : v
          .parse(
            v.pipe(
              v.array(v.strictObject({ value: uuidSchema })),
              v.minLength(1),
              v.maxLength(100)
            ),
            value
          )
          .map((item) => item.value)
    await directory.change([...new Set(ids)], { group: { value: rule.value, add: op === 'add' } })
    return c.body(null, 204)
  })
  return async (request: Request) => app.fetch(request)
}
