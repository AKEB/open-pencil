import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { testPath } from '#tests/helpers/paths'

export function setupHandoff() {
  let currentPage: Page
  const editor = {
    get page() {
      return currentPage
    }
  }
  const id = (key: string) => editor.page.getByTestId(key)
  test.beforeEach(async ({ page }) => {
    currentPage = page
    if (test.info().title.startsWith('B23')) await page.clock.install()
    await page.goto('/?test')
    await new CanvasHelper(page).waitForInit()
    await editor.page.evaluate(() => {
      window.showSaveFilePicker = undefined
    })
    const title = test.info().title
    const samples = [
      ['B75', 'offers', 'Offers'],
      ['B37', 'tour', 'Tour 45'],
      ['B28', 'rooms', 'Выбор переговорной'],
      ['B21', 'booking', 'Участники']
    ] as const
    const [file, layer] = (() => {
      if (title.endsWith('in rooms')) return ['rooms', 'Выбор переговорной']
      const entry = samples.find(([prefix]) => title.startsWith(prefix))
      return entry ? [entry[1], entry[2]] : ['pilot', 'Basket']
    })()
    await drop(await readFile(testPath('fixtures', 'handoff/' + file + '.fig')))
    await expect(editor.page.getByRole('progressbar', { name: 'Preparing document' })).toHaveCount(
      0,
      { timeout: 30000 }
    )
    await expect(editor.page.getByText(layer, { exact: true }).first()).toBeVisible({
      timeout: 15000
    })
  })
  async function drop(bytes: Uint8Array, name = 'Shop.fig') {
    await id('canvas-element')
      .first()
      .evaluate(
        (el, { bytes, name }) => {
          const dataTransfer = new DataTransfer()
          dataTransfer.items.add(new File([new Uint8Array(bytes)], name))
          for (const name of ['dragover', 'drop'])
            el.dispatchEvent(
              new DragEvent(name, {
                bubbles: true,
                cancelable: true,
                clientX: 500,
                clientY: 300,
                dataTransfer
              })
            )
        },
        { bytes: Array.from(bytes), name }
      )
    const title = test.info().title
    if (title.startsWith('B28') || title.endsWith('in rooms')) {
      const picker = id('fig-page-picker')
      await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(2)
      await id('fig-import-confirm').click()
    }
  }
  async function inspect(name: string) {
    await id('dev-inspect')
      .getByRole('button', { name: new RegExp(name) })
      .first()
      .click()
  }
  return { editor, id, drop, inspect }
}
