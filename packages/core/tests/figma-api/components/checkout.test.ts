import { test, expect } from 'bun:test'

import { createAPI } from '#core-tests/helpers/figma-api'

import { registerTestFont } from '@open-pencil/test-support/fonts/bundled'

import { graphOf } from '#core/figma-api/graph'
import { renderNodesToHTML } from '#core/io/formats/html'
test('a developer exports a single checkout button with translated copy and no hidden promotional badge or other page text', async () => {
  await registerTestFont()
  const api = createAPI()
  const component = api.createComponent()
  const label = api.createText()
  label.characters = 'Pay'
  const badge = api.createText()
  badge.characters = 'Discount preview'
  component.appendChild(label)
  component.appendChild(badge)
  const text = component.addComponentProperty('Button text', 'TEXT', 'Pay')
  const show = component.addComponentProperty('Offer', 'BOOLEAN', true)
  label.componentPropertyReferences = { characters: text }
  badge.componentPropertyReferences = { visible: show }
  const standard = component.createInstance()
  const localized = component.createInstance()
  localized.setProperties({ [text]: 'Оплатить', [show]: false })
  expect(standard.componentProperties[text]?.value).toBe('Pay')
  expect(standard.componentProperties[show]?.value).toBe(true)
  expect(localized.componentProperties[text]?.value).toBe('Оплатить')
  expect(localized.componentProperties[show]?.value).toBe(false)
  api.createText().characters = 'Other confidential details'
  const { html } = await renderNodesToHTML(graphOf(api), [localized.id], { html: 'standalone' })
  expect(html.includes('Оплатить')).toBe(true)
  expect(html.includes('Discount preview')).toBe(false)
  expect(html.includes('Other confidential details')).toBe(false)
})
