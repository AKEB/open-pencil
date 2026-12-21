import { expect, test } from '#tests/e2e/fixtures'
import { consultation } from '#tests/helpers/consultation'
import { showExternalVideo } from '#tests/helpers/external-video'
import { setupHandoff } from '#tests/helpers/handoff'
import { demoDeck } from '#tests/helpers/slide-demo'
import { slidePhoto } from '#tests/helpers/slide-photo'

const { editor, id, drop } = setupHandoff()

test('B114 · a speaker demonstrates a linked checkout and returns to the same slide before going forward', async () => {
  await drop(await demoDeck(), 'Demo.fig')
  const deck = id('deck')
  await deck.getByText('Speaker notes', { exact: true }).click()
  await deck.getByLabel('Linked flow').selectOption({ label: 'Checkout' })
  await deck.getByText('Present slides').click()
  const audience = id('audience')
  await audience.getByText('Run demo').click()
  const player = id('prototype-player')
  await expect(player.locator('header strong')).toHaveText('Customer')
  await player.locator('img:visible').first().click()
  await expect(player.locator('header strong')).toHaveText('Receipt')
  await player.getByRole('button', { name: /Close/ }).click()
  await expect(audience.getByText('1 / 2')).toBeVisible()
  await audience.getByText('Next').click()
  await expect(audience.getByText('2 / 2')).toBeVisible()
  await expect(audience.getByText('Run demo')).toHaveCount(0)
})

test('B107 · a presenter opts into one external video, pauses it and returns to slides offline', async () => {
  await showExternalVideo({ editor, id, drop })
})

test('B109 · a presenter removes the colour on only one copy of a photo in exported slide PNGs', async () => {
  await slidePhoto({ editor, id, drop })
})

test('B039 · correct a booking date and confirm once', () => consultation(editor.page))
