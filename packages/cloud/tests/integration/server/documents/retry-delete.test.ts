import { expect, test } from 'bun:test'

import { contractClient, outcome } from '#cloud-tests/helpers/contract'
import { trashApp } from '#cloud-tests/helpers/trash'

test('a delayed delete only moves the creator’s unchanged revision to Trash once', async () => {
  const env = await trashApp({ roles: { bob: 'editor' } })
  try {
    const documentId = await env.create('Sketch')
    await env.withRevision(documentId)
    const { workspaceId } = env
    const api = contractClient(env.app).documents
    const [doc] = (await api.list({ params: { workspaceId } })).documents
    if (!doc?.currentRevisionId) throw new Error('No saved document')
    const body = {
      workspaceId,
      revision: doc.currentRevisionId,
      requestedAt: new Date().toISOString()
    }
    const retry = (patch: Partial<typeof body> = {}) =>
      outcome(api.retryDelete({ params: { documentId }, body: { ...body, ...patch } }))
    const conflict = { status: 409, code: 'revision_conflict' }
    expect(await retry({ revision: crypto.randomUUID() })).toEqual(conflict)
    expect(await retry({ workspaceId: crypto.randomUUID() })).toEqual(conflict)
    expect(await retry({ requestedAt: doc.updatedAt })).toEqual(conflict)
    env.as('bob')
    expect(await retry()).toEqual(conflict)
    env.as('alice')
    expect(await retry()).toBe('ok')
    expect(await env.listed()).toEqual([])
    expect(await env.restore(documentId)).toBe('ok')
    expect(await retry()).toEqual(conflict)
    expect(await env.listed()).toEqual([documentId])
  } finally {
    await env.runtime.close()
  }
})
