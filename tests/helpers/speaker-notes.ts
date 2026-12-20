import type { Locator, Page } from '@playwright/test'

import { expect } from '#tests/e2e/fixtures'

/** Inject a second saved version into the open document. The two-client test
 * in board-orders exercises the corresponding updates across Yjs. */
export async function reviewSpeakerNotes(page: Page, deck: Locator, notes: Locator) {
  const save = deck.getByText('Save notes', { exact: true })
  const coauthor = async (value: string) =>
    page.evaluate((text) => {
      const store = window.openPencil?.getStore?.()
      const slide =
        store && Array.from(store.graph.getAllNodes()).find((item) => item.type === 'SLIDE')
      if (!store || !slide?.slide) throw new Error('No editable slide')
      store.updateNode(slide.id, { slide: { ...slide.slide, notes: text } })
    }, value)
  await notes.fill('Welcome\nDemo\nQ&A')
  await save.click()
  await notes.fill('My welcome\nDemo\nQ&A')
  await coauthor('Welcome\nDemo\nContact support')
  await expect(save).toBeDisabled()
  await deck.getByText('Merge into draft').click()
  await expect(notes).toHaveValue('My welcome\nDemo\nContact support')
  await save.click()
  await notes.fill('New private note')
  await coauthor('Other private note')
  await expect(save).toBeDisabled()
  await expect(deck.getByTestId('saved-notes')).toHaveValue('Other private note')
  await deck.getByText('Keep both in draft').click()
  await expect(notes).toHaveValue('Other private note\nNew private note')
  await save.click()
}
