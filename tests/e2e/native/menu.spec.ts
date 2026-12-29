import { strict as assert } from 'node:assert'

import { ensureNativeEditorReady } from '#tests/helpers/tauri/editor-snapshot'
import { invokeNative } from '#tests/helpers/tauri/invoke'

describe('desktop editor menus', () => {
  it('opens the in-window menu while the system menu stays installed', async () => {
    await browser.switchToWindow(await browser.getWindowHandle())
    await ensureNativeEditorReady()
    const bar = await $('[role="menubar"]')
    await bar.waitForDisplayed({ timeout: 30_000 })
    const triggers = await bar.$$('[role="menuitem"]')
    assert.equal(triggers.length, 7)
    await browser.execute((trigger) => trigger.focus(), triggers[0])
    await browser.keys('Enter')
    const menu = await $('[role="menu"]')
    await menu.waitForDisplayed()
    try {
      const checked = await invokeNative<boolean>('native_menu_checked', { id: 'snap-objects' })
      assert.equal(typeof checked, 'boolean')
    } finally {
      await browser.keys('Escape')
    }
  })
})
