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
