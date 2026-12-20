import { test, expect } from 'bun:test'

import { toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'

import { tableFields, assetSummary } from '@/app/editor/handoff/form-assets'
import { insertOrder, parseOrder } from '@/app/editor/handoff/order-form'
import { pigment } from '@/app/editor/handoff/palette'

test('a training team turns a field table and approved banner into branded booking screens, independently of another team', () => {
  const editor = createEditor()
  const schedule = tableFields('field\ttype\r\nУчастник\ttext\r\nДата\tdate\n')
  const plan = parseOrder({ title: 'Тренинг', button: 'Далее', ...schedule })
  expect(plan.dateField).toEqual('Дата')
  const banner = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const theme = JSON.stringify({
    accent: '#330011',
    background: '#fffafa',
    foreground: '#000000',
    font: 'Inter'
  })
  const assets = { theme, banner }
  const info = assetSummary(assets, schedule)
  expect(info).toContain('Участник')
  expect(info).toContain('#330011')
  expect(info).not.toContain('iVBOR')
  const first = insertOrder(editor, plan, { review: 'Проверка', back: 'Назад' }, assets)
  const screens = editor.graph.getChildren(editor.state.currentPageId)
  expect(screens).toHaveLength(2)
  for (const screen of screens) {
    const items = editor.graph.getChildren(screen.id)
    expect(items.find((n) => n.name === 'Submit')?.fills[0].color).toEqual(pigment('#330011'))
    expect(items.find((n) => n.name === 'Banner')?.fills[0].type).toBe('IMAGE')
    expect(items.some((n) => n.text === 'Дата')).toBe(true)
  }
  const other = insertOrder(editor, plan)
  expect(editor.graph.getChildren(other).some((n) => n.name === 'Banner')).toBe(false)
  editor.undoAction()
  expect(editor.graph.getNode(first)).toBeTruthy()
  editor.undoAction()
  expect(editor.graph.getNode(first)).toBeFalsy()
})
test('unsupported attachments and untrusted fields leave no screens or new assets', () => {
  const editor = createEditor()
  for (const table of [
    'field\ttype\nEmail\tscript',
    'field\ttype\nEmail\ttext\nEmail\tdate',
    'field\ttype\nДата\tdate\nДень\tdate',
    'field\ttype\n<img>\ttext'
  ])
    expect(() => tableFields(table)).toThrow()
  for (const assets of [
    { banner: new TextEncoder().encode('<svg/>') },
    { theme: '{"url":"other-team"}' }
  ]) {
    expect(() =>
      insertOrder(editor, { title: 'X', button: 'Add', fields: ['Name'] }, undefined, assets)
    ).toThrow()
  }
  expect(editor.graph.getChildren(editor.state.currentPageId)).toHaveLength(0)
  expect(editor.graph.images.size).toBe(0)
})
