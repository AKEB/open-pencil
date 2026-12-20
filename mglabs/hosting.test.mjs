import { expect, test } from 'bun:test'

import { hosting } from './hosting.mjs'

test('private previews stay local and a production endpoint cannot silently drop HTTPS', () => {
  expect(hosting(8020, '127.0.0.1:8020', {})).toMatchObject({
    origin: 'http://127.0.0.1:8020',
    server: { hostname: '127.0.0.1' }
  })
  expect(() => hosting(443, 'orders.example.org', { MGLABS_BIND: '0.0.0.0' })).toThrow('TLS')
  expect(() => hosting(443, 'orders.example.org', { MGLABS_TLS_CERT: 'not-set' })).toThrow('Both')
  expect(() => hosting(443, 'host@orders.example.org', {})).toThrow()
  expect(() => hosting(443, 'orders.example.org/a', {})).toThrow()
})
