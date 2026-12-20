import { test, expect } from 'bun:test'

import { openDiscussion, discussionPrompt, decisionQuotes } from '@/app/editor/handoff/discussion'

test('a facilitator sees exact decisions, without closed topics, deleted offers, authors or another team’s notes', () => {
  const thread = {
    id: 'price-query',
    nodeId: 'checkout',
    author: 'Hidden author',
    resolved: false,
    text: 'Which price?',
    replies: [
      { id: 'early', text: 'Early draft', deleted: true },
      { id: 'final', text: 'Agreed on €27' }
    ]
  }
  const all = [
    thread,
    { ...thread, id: 'old', resolved: true, text: 'Former decision' },
    { ...thread, id: 'removed', deleted: true, text: 'Withdrawn' },
    { ...thread, id: 'team', nodeId: 'secret', text: 'Private' },
    { ...thread, id: 'design', text: 'Have we chosen a color?', replies: [] }
  ]
  const entries = openDiscussion('checkout', all)
  const prompt = discussionPrompt(entries)
  for (const hidden of [
    'Hidden author',
    'Early draft',
    'Former decision',
    'Withdrawn',
    'Private',
    'price-query',
    'checkout'
  ])
    expect(prompt).not.toContain(hidden)
  expect(prompt).toContain('Agreed on €27')
  expect(decisionQuotes(entries, '[2,0]')).toEqual([
    { thread: 'price-query', message: { id: 'final', text: 'Agreed on €27' } }
  ])
  for (const response of ['[3,1]', '["€33",0]', '[2]', '[2,1,0]', '[1,-1]'])
    expect(() => decisionQuotes(entries, response)).toThrow()
  thread.resolved = true
  const remaining = openDiscussion('checkout', all)
  expect(() => decisionQuotes(remaining, '[2,0]')).toThrow()
  expect(discussionPrompt(remaining)).not.toContain('€27')
  expect(() =>
    discussionPrompt(
      openDiscussion('checkout', [{ ...thread, resolved: false, text: 'x'.repeat(12001) }])
    )
  ).toThrow()
})
