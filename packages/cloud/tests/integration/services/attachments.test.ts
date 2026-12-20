import { afterEach, expect, test } from 'bun:test'

import { responseJSON } from '#cloud-tests/helpers/response'
import { creditWalletSchema } from '#cloud/contract'

import { expectDefined } from '@open-pencil/test-support/assert'

import { MODEL, relay, closeRelays } from './relay'

afterEach(closeRelays)
test('a studio sends the approved PNG and UTF-8 price list together. Invalid, remote and oversized files cost nothing', async () => {
  const ctx = await relay(
    () => Response.json({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } }),
    { cap: 10, inlineBytes: 100 }
  )
  const token = await ctx.token()
  async function balance() {
    return (
      await responseJSON(await ctx.client.v1.wallet.$get({}, ctx.auth(token)), creditWalletSchema)
    ).balance
  }
  const photo = {
    type: 'image_url',
    image_url: {
      url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
    }
  }
  // product,price followed by card,4
  const doc = (
    filename: string,
    file_data = 'data:text/csv;base64,cHJvZHVjdCxwcmljZQpjYXJkLDQ='
  ) => ({ type: 'file', file: { filename, file_data } })
  const prices = doc('prices.csv')
  const submit = async (...content: unknown[]) => {
    const response = await ctx.complete(token, {
      model: MODEL,
      messages: [{ role: 'user', content }]
    })
    await response.text()
    return response.status
  }
  for (const set of [
    [photo, photo],
    [{ ...photo, image_url: { url: photo.image_url.url.replace('O+ip1s', 'O+jRZk') } }],
    [{ ...photo, image_url: { url: photo.image_url.url.replace('image/png', 'image/jpeg') } }],
    [doc('bad.csv', 'data:text/csv;base64,/w==')],
    [doc('costs.zip')],
    [doc('../list.csv')],
    [{ type: 'image_url', image_url: { url: 'https://example.org/external.png' } }],
    [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }],
    [prices, { type: 'file', file: { file_id: 'shared' } }]
  ])
    expect(await submit(...set)).toBe(400)
  expect(ctx.calls).toHaveLength(0)
  expect(await balance()).toBe(10)
  expect(await submit({ type: 'text', text: 'Review price' }, photo, prices)).toBe(200)
  await Promise.all(ctx.settled)
  expect(ctx.calls).toHaveLength(1)
  expect(expectDefined(ctx.calls[0]).body.messages).toMatchObject([
    { content: [{ text: 'Review price' }, photo, prices] }
  ])
  expect(await balance()).toBeLessThan(10)
})
