import { expect, test } from 'bun:test'

import { watchWorkspaceImports } from '@/app/cloud/workspaces/imports'

test('Home ignores timeouts and stops watching after it leaves the workspace', async () => {
  const controller = new AbortController()
  let calls = 0
  let refreshes = 0
  await watchWorkspaceImports(
    async () => (++calls === 1 ? '0' : 'changed'),
    () => {
      refreshes++
      controller.abort()
    },
    controller.signal
  )
  expect(calls).toBe(2)
  expect(refreshes).toBe(1)
})

test('a late import for the previous workspace never refreshes this one', async () => {
  const controller = new AbortController()
  let refreshes = 0
  await watchWorkspaceImports(
    async () => {
      controller.abort()
      return 'changed'
    },
    () => refreshes++,
    controller.signal
  )
  expect(refreshes).toBe(0)
})
