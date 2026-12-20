import { expect, test } from 'bun:test'

import { readBrief } from '@/app/editor/handoff/brief'
test('only the title, ticket and public description become the draft, including multilingual lists', () => {
  const description = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Чек' }] },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Send PDF' }] }]
          }
        ]
      }
    ]
  }
  expect(
    readBrief(
      'ticket.json',
      JSON.stringify({
        key: 'PAY-87',
        fields: { summary: 'Pay', description, assignee: 'private' }
      })
    )
  ).toEqual({ issue: 'PAY-87', text: '# Pay\nЧек\n- Send PDF' })
  expect(
    readBrief(
      'issue.json',
      JSON.stringify({ iid: 42, title: 'Order', description: 'No duplicate', author: 'secret' })
    ).text
  ).toBe('# Order (#42)\nNo duplicate')
  expect(readBrief('manual.md', ' # Invoice\r\n- [ ] Print ').text).toBe('# Invoice\n- [ ] Print')
})
test('incomplete, oversized and unsupported content never becomes a truncated approval', () => {
  for (const input of [
    '{}',
    '{',
    '{"key":"A-1","fields":{"summary":"ok","description":{"type":"media"}}}'
  ])
    expect(() => readBrief('ticket.json', input)).toThrow()
  expect(() => readBrief('file.md', 'x'.repeat(4001))).toThrow()
  expect(() => readBrief('file.txt', '   ')).toThrow()
})
