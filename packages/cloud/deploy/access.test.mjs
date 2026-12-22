import { test, expect } from 'bun:test'

import { accessReadiness } from './access.mjs'
const complete = {
  OPENPENCIL_PROXY_SSO: 'on',
  OPENPENCIL_PROXY_SSO_DOMAINS: 'store.test,ops.test',
  OPENPENCIL_SESSION_IDLE_SECONDS: '1200',
  OPENPENCIL_PROXY_SSO_DEFAULT_TEAMS: JSON.stringify(
    ['store.test', 'ops.test'].map((domain) => ({ domain, workspaceId: crypto.randomUUID() }))
  )
}
test('149 | all approved domains have a destination and the report carries no identities', () => {
  expect(accessReadiness(complete)).toEqual({ domains: 2, assigned: 2, idleSeconds: 1200 })
})
test('149 | reject a new installation with no expiry or a team missing from the policy', () => {
  for (const name of Object.keys(complete))
    expect(() => accessReadiness({ ...complete, [name]: undefined })).toThrow()
  expect(() =>
    accessReadiness({ ...complete, OPENPENCIL_PROXY_SSO_DOMAINS: 'ops.test,store.test,new.test' })
  ).toThrow()
})

import { recoveryTargets } from './recovery/targets.mjs'
test('170 | recovery within the time budget still fails when the snapshot is too old', () => {
  expect(
    recoveryTargets(501, 1000, { MGLABS_RPO_MS: '500', MGLABS_RTO_MS: '1000' }).missed
  ).toEqual(['RPO_MS'])
  expect(recoveryTargets(1, 1, {}).unconfigured).toHaveLength(2)
  expect(() => recoveryTargets(1, 1, { MGLABS_RPO_MS: 'x' })).toThrow()
})

import { createHash } from 'node:crypto'

import { placement } from './recovery/placement.mjs'
test('F191 T008 | the administrator locates originals, thumbnails and versions, catches misplaced previews and late removal of backups', () => {
  const copies = ['original', 'thumbnail', 'revision'].flatMap((kind) => {
    const checksum = createHash('sha256').update(kind).digest('hex')
    return [
      { kind, store: 'live', zone: 'east', checksum },
      { kind: 'backup', store: 'vault', zone: 'west', checksum }
    ]
  })
  const plan = { project: 'checkout', policy: { primary: 'east', backup: 'west' }, copies }
  expect(placement(plan).violations).toEqual([])
  expect(placement({ ...plan, copies: copies.slice(0, -1) }).violations).toContain('missing-backup')
  expect(
    placement({ ...plan, copies: [...copies, { ...copies[2], zone: 'west' }] }).violations
  ).toContain('wrong-zone-thumbnail')
  const purgeBy = '2026-01-01T00:00:00Z',
    now = Date.parse(purgeBy)
  const removed = copies.map((c) => ({ ...c, removedAt: purgeBy }))
  expect(placement({ ...plan, purgeBy, copies: removed }, now).violations).toEqual([])
  expect(
    placement({ ...plan, purgeBy, copies: [...removed, copies[1]] }, now).violations
  ).toContain('late-removal-backup')
})
