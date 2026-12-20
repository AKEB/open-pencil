import { expect, type Locator } from '@playwright/test'
export async function tryProperties(panel: Locator) {
  const sandbox = panel.getByText('Try properties without editing')
  await sandbox.click()
  const name = panel.getByLabel('$name', { exact: true })
  const sample = panel.getByTestId('example-code')
  // Capture the exact handoff without replacing the developer's system clipboard.
  await panel.evaluate((node) => {
    Object.defineProperty(navigator.clipboard, 'write', {
      configurable: true,
      value: async (items: ClipboardItem[]) => {
        const data = await items[0].getType('text/plain')
        node.setAttribute('data-last-copy', await data.text())
      }
    })
    const command = document.execCommand.bind(document)
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: (action: string, show?: boolean, value?: string) => {
        if (action !== 'copy') return command(action, show, value)
        const target = document.activeElement
        if (!(target instanceof HTMLTextAreaElement)) return false
        node.setAttribute(
          'data-last-copy',
          target.value.slice(target.selectionStart, target.selectionEnd)
        )
        return true
      }
    })
  })
  try {
    await name.fill('Pending')
    await expect(sample).toContainText(":loading='true' :quantity='8'")
    const pending = await sample.innerText()
    await panel.getByRole('button', { name: 'Copy example' }).click()
    await expect(panel).toHaveAttribute('data-last-copy', pending)
    await name.fill('Unknown')
    await expect(panel.getByRole('button', { name: 'Copy example' })).toBeDisabled()
    await panel.getByRole('button', { name: 'Reset properties' }).click()
    await expect(name).toHaveValue('Button')
    await expect(panel.getByTestId('example-code')).toContainText(":loading='false' :quantity='4'")
    await panel.getByRole('button', { name: 'Copy example' }).click()
    await expect(panel).toHaveAttribute('data-last-copy', await sample.innerText())
  } finally {
    await panel.page().evaluate(() => {
      Reflect.deleteProperty(navigator.clipboard, 'write')
      Reflect.deleteProperty(document, 'execCommand')
    })
  }
  await sandbox.click()
}
