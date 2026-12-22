import { expect, test } from 'bun:test'

import { capabilities } from '../vite/mglabs-profile'
import { checklist } from './acceptance/evidence.mjs'
import { checkInstallation } from './acceptance/installation.mjs'

const base = { VITE_MGLABS_PROTOTYPE_EDIT: 'on' }
const build = {
  target: 'cloud',
  version: '1',
  licenses: { editor: 'MIT', cloud: 'Apache-2.0' },
  features: capabilities(base, 'cloud')
}
test('167 | IT can install the editing profile without a model, publishing service or company fonts', () => {
  expect(checkInstallation(build, 'standard', '1')).toEqual([])
  for (const key of Object.keys(build.features))
    expect(() =>
      checkInstallation(
        { ...build, features: { ...build.features, [key]: !build.features[key] } },
        'standard',
        '1'
      )
    ).toThrow(key)
  expect(() => checkInstallation(build, 'standard', '2')).toThrow('version')
  expect(() => checkInstallation(build, 'studio', '1')).toThrow('generation')
})
test('167 | a new team must see the required services before enabling the studio', () => {
  const features = { ...build.features, generation: true, kits: true, fonts: true }
  expect(checkInstallation({ ...build, features }, 'studio', '1')).toEqual([
    'team-fonts',
    'local-model',
    'form-kits'
  ])
  expect(() =>
    checkInstallation({ ...build, features: { ...features, retouch: true } }, 'studio', '1')
  ).toThrow('media')
})

const item = {
  id: 'T011',
  name: 'Guest permissions',
  priority: 'P0',
  owner: 'IT',
  expected: 'Viewer cannot save',
  stage: 171
}
const observation = {
  id: item.id,
  actor: 'viewer',
  device: 'browser',
  at: '2026-01-01T00:00:00Z',
  environment: 'lab',
  outcome: 'passed',
  log: 'a'.repeat(64),
  observed: 'Save refused'
}
test('168 | a new installation or changed acceptance rule reopens the check, retries keep the failure', () => {
  const list = checklist([item], 'cloud')
  const record = { ...observation, scenario: list.items[0].scenario, build: list.build }
  expect(checklist([item], 'studio').record(record)).toBe(false)
  expect(checklist([{ ...item, expected: 'No export' }], 'cloud').record(record)).toBe(false)
  expect(() => checklist([item, item], 'cloud')).toThrow()
  list.record({ ...record, outcome: 'failed' })
  list.record({ ...record, at: '2026-01-01T00:01:00Z' })
  expect(list.items[0].history.map((e) => e.outcome)).toEqual(['failed', 'passed'])
  expect(() => list.record(record)).toThrow()
})

test('181 | an unsigned catalog cannot silently enter a managed build', () => {
  expect(() => capabilities({ ...base, VITE_MGLABS_WIDGET_CATALOG: '[]' }, 'cloud')).toThrow(
    'Signed catalog incomplete'
  )
})

import { decide } from './acceptance/decision.mjs'
test('186 | a lab pass cannot release a team and a duplicate order stops expansion even after acceptance', () => {
  const list = checklist([item, { ...item, id: 'F002', stage: 177, priority: 'P1' }], 'cloud')
  const team = {
    group: 'design',
    rollbackOwner: 'IT',
    reviewBy: '2028-01-01T00:00:00Z',
    modules: [177],
    cycle: 'c'.repeat(64),
    incidents: []
  }
  const assess = (extra = {}) =>
    decide(list, { ...team, ...extra }, Date.parse('2027-01-01T00:00:00Z'))
  for (const row of list.items)
    list.record({ ...observation, id: row.id, build: list.build, scenario: row.scenario })
  expect(assess().gaps).toHaveLength(2)
  for (const row of list.items)
    list.record({
      ...observation,
      id: row.id,
      build: list.build,
      scenario: row.scenario,
      environment: 'target',
      at: '2026-02-01T00:00:00Z'
    })
  expect(assess().decision).toBe('READY FOR REVIEW')
  for (const reason of ['lost-edit', 'revoked-access', 'duplicate-order'])
    expect(assess({ incidents: [reason] }).decision).toBe('STOP')
  expect(assess({ cycle: null }).decision).toBe('STOP')
  expect(assess({ reviewBy: '2026-05-01T00:00:00Z' }).decision).toBe('STOP')
})

test('186 | an empty or replaced journal cannot stand in for an observed business test', async () => {
  const { auditPilot } = await import('./acceptance/evidence.mjs')
  const { createHash } = await import('node:crypto')
  const list = checklist([item, { ...item, id: 'F001' }], 'studio')
  const [first] = list.items
  const data = Buffer.from('viewer refused')
  const event = {
    ...observation,
    build: list.build,
    scenario: first.scenario,
    log: createHash('sha256').update(data).digest('hex')
  }
  list.record(event)
  const assess = (bytes) => auditPilot(list, async () => bytes, Date.parse('2026-02-01T00:00:00Z'))
  expect((await assess(data)).observed).toBe(1)
  expect((await assess(Buffer.from('changed'))).observed).toBe(0)
  expect((await assess(null)).observed).toBe(0)
  list.record({ ...event, at: '2026-01-01T00:01:00Z', outcome: 'failed' })
  expect((await assess(data)).gaps.map((r) => r.reason)).toEqual(['lab/failed', 'missing'])
})
