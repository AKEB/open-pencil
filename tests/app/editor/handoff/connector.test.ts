import { test, expect } from 'bun:test'

import { readConnector } from '@/app/integrations/mcp/workspace'
test('a team may only propose a credential-free endpoint on an approved origin', () => {
  const origins = ['https://jobs.example.org']
  const spec = { name: 'Orders', url: origins[0] + '/mcp', access: 'Status only' }
  const check = (changes: object) => readConnector(JSON.stringify({ ...spec, ...changes }), origins)
  expect(check({})).toEqual(spec)
  for (const url of [
    'https://unknown.example.org/mcp',
    spec.url + '?key=1',
    spec.url + '/more',
    'http://localhost/mcp',
    'https://secret@jobs.example.org/mcp'
  ])
    expect(() => check({ url })).toThrow()
  expect(() => check({ name: 'open-pencil' })).toThrow()
  expect(() => check({ bearer: 'private' })).toThrow()
})
