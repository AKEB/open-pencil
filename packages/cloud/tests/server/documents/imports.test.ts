import { expect, test } from 'bun:test'

import { createImportNotifications } from '#cloud/server/documents/imports'

test('a committed import wakes every watcher of its workspace and closes the reconnect gap', async () => {
  const imports = createImportNotifications(100)
  const first = imports.wait('A', '0')
  const second = imports.wait('A', '0')
  const other = imports.wait('B', '0')
  imports.notify('A')
  const cursor = await first
  expect(cursor).not.toBe('0')
  expect(await second).toBe(cursor)
  imports.notify('A')
  expect(await imports.wait('A', cursor)).not.toBe(cursor)
  expect(await other).toBe('0')
})

test('a cancelled wait leaves the other client connected', async () => {
  const imports = createImportNotifications()
  const controller = new AbortController()
  const closed = imports.wait('A', '0', controller.signal)
  const open = imports.wait('A', '0')
  controller.abort()
  imports.notify('A')
  expect(await closed).toBe('0')
  expect(await open).not.toBe('0')
})
