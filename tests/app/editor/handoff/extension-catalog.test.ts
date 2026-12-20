import { expect, test } from 'bun:test'

import { dimensions } from '@/app/editor/handoff/inspector-widget'
import { catalog, subscriptions, updateSubscription } from '@/app/editor/handoff/widget-catalog'

const pack = { id: 'brand', name: 'Brand tools', manifest: JSON.parse(dimensions) }
test('a developer approves only the fields reviewed, and removing a widget or changing its permissions invalidates previous consent', () => {
  const initial = catalog(JSON.stringify([pack]))
  const saved = updateSubscription(initial, null, 'brand', true)
  expect(subscriptions(initial, saved)).toEqual(initial)
  expect(subscriptions(catalog('[]'), saved)).toEqual([])
  const changed = catalog(
    JSON.stringify([{ ...pack, manifest: { ...pack.manifest, fields: ['color'] } }])
  )
  expect(subscriptions(changed, saved)).toEqual([])
  expect(subscriptions(initial, updateSubscription(initial, saved, 'brand', false))).toEqual([])
  expect(() => updateSubscription(initial, saved, 'unlisted', true)).toThrow()
})
test('a broken deployment never silently enables unapproved capabilities', () => {
  expect(() => catalog(JSON.stringify([pack, pack]))).toThrow()
  expect(() =>
    catalog(JSON.stringify([{ ...pack, manifest: { ...pack.manifest, permission: 'network' } }]))
  ).toThrow()
  expect(() => catalog(JSON.stringify([{ ...pack, script: 'readUsers' }]))).toThrow()
  expect(() => catalog('')).toThrow()
  expect(() => subscriptions(catalog(), '{')).toThrow()
})

test('a QA engineer describes a tool in Russian and installs only its listed fields. Network, scripts and changing a saved tool in place are refused', async () => {
  const { widgetForTask, localWidgets, changeLocalWidget } =
    await import('@/app/editor/handoff/custom-widget')
  const manifest = widgetForTask('Покажи размеры и прозрачность')
  const tool = { name: 'QA', manifest }
  const storage = changeLocalWidget(null, tool)
  const [entry] = localWidgets(storage)
  expect(JSON.parse(entry.manifest).fields).toEqual(['width', 'height', 'opacity'])
  expect(() => changeLocalWidget(storage, tool)).toThrow()
  expect(() => widgetForTask('Отправить размеры через сеть')).toThrow()
  expect(() =>
    changeLocalWidget(storage, { name: 'Code', manifest: '{"script":"run()"}' })
  ).toThrow()
  expect(localWidgets(changeLocalWidget(storage, entry.id))).toEqual([])
})
