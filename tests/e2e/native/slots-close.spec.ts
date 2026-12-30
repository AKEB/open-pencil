import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

describe('closing a selected FIG page', () => {
  it('keeps the edited slot in a recoverable draft', async () => {
    const file = await readFile(join(process.cwd(), 'tests', 'fixtures', 'slots.fig'))
    await browser.waitUntil(() => browser.execute(() => Boolean(window.openPencil?.getStore?.())))
    await browser.execute((encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'slots.fig'))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
    }, file.toString('base64'))
    async function click(selector: string) {
      await browser.waitUntil(
        () =>
          browser.execute((css) => {
            const element = document.querySelector<HTMLElement>(css)
            if (!element || element.matches(':disabled')) return false
            element.click()
            return true
          }, selector),
        { timeoutMsg: selector }
      )
    }
    await click('[data-test-id="fig-page-picker"] [role="group"] label span.break-words')
    await click('[data-test-id="fig-import-confirm"]')
    const layerName = () =>
      browser.execute(() => {
        const s = window.openPencil?.getStore?.()
        return s?.graph.getChildren(s.state.currentPageId)[0]?.name
      })
    await browser.waitUntil(() =>
      browser.execute(() => {
        const s = window.openPencil?.getStore?.()
        return (
          s?.graph.getNode(s.state.currentPageId)?.name === 'Slots fixture' &&
          s.graph.getChildren(s.state.currentPageId).length > 0
        )
      })
    )
    await browser.execute(() => {
      const s = window.openPencil?.getStore?.()
      if (!s) throw Error('No editor')
      const layer = s.graph.getChildren(s.state.currentPageId)[0]
      s.graph.updateNode(layer.id, { name: 'Saved slot' })
      s.requestRender()
    })
    assert.equal(await layerName(), 'Saved slot')
    const close = '[data-test-id="tabbar-close"][aria-label*="slots"]'
    await click(close)
    await browser.waitUntil(() => browser.execute((css) => !document.querySelector(css), close))
    await click('[data-test-id="tabbar-tab"]')
    await click('[data-test-id="home-recovery"] [data-slot="document-entry"] [data-slot="trigger"]')
    await browser.waitUntil(async () => (await layerName()) === 'Saved slot')
  })
})
