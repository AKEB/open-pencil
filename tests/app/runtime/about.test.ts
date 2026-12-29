import { afterEach, expect, test } from 'bun:test'

import { desktopInfo, webPlatform } from '@/app/runtime/about'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

afterEach(async () => {
  if (typeof window !== 'undefined') Reflect.deleteProperty(window, '__TAURI_OS_PLUGIN_INTERNALS__')
  await clearTauriMocks()
})

test('About reads the installed corporate app version independently of the frontend', async () => {
  const responses: Record<string, string> = {
    'plugin:app|version': '0.18.2',
    'plugin:app|name': 'OpenPencil MGLabs',
    'plugin:app|identifier': 'pro.mglabs.openpencil'
  }
  await mockTauriIPC((cmd) => responses[cmd])
  Object.assign(window, {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: 'macos', version: '15.3', arch: 'aarch64' }
  })
  expect(await desktopInfo()).toEqual({
    name: 'OpenPencil MGLabs',
    version: '0.18.2',
    corporate: true,
    platform: 'macOS 15.3 · Apple Silicon'
  })
})

test('The browser report omits the full user agent', () => {
  expect(
    webPlatform({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/139.0',
      maxTouchPoints: 0
    })
  ).toBe('Windows · Firefox 139')
})
