import { expect, test } from 'bun:test'

import { readTemplates, saveTemplate, removeTemplate } from '@/app/editor/handoff/templates'
test('a repeat order reuses field definitions without storing customer answers or replacing an existing template', () => {
  const form = { title: 'Booking', fields: ['Name', 'Phone'], button: 'Book' }
  const saved = saveTemplate('form', null, 'Hotel', JSON.stringify(form))
  expect(readTemplates('form', saved)[0].content).toEqual(JSON.stringify(form))
  expect(() => saveTemplate('form', saved, ' hotel ', JSON.stringify(form))).toThrow()
  expect(() =>
    saveTemplate('form', saved, 'Customer', JSON.stringify({ ...form, answers: ['123'] }))
  ).toThrow()
  expect(removeTemplate('form', saved, 'Hotel')).toEqual('[]')
})
test('instructions are named, reusable and scoped to their own task, damaged libraries cannot be overwritten', () => {
  const saved = saveTemplate('copy', null, 'Tone', 'Use short sentences')
  expect(readTemplates('copy', saved)[0].content).toBe('Use short sentences')
  expect(() => readTemplates('motion', saved)).toThrow()
  expect(() => saveTemplate('name', '{', 'New', 'Rename')).toThrow()
  expect(() => saveTemplate('name', null, 'New', '  ')).toThrow()
})
