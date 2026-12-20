import { expect, test } from 'bun:test'

import { CloudAPIError, openProtected } from '@open-pencil/cloud/client'
import type { ResolveDocumentShareInput } from '@open-pencil/cloud/contract'

test('the shared document, its images and the relay can reuse a grant without resending the password', async () => {
  const original = { secret: 'original' }
  const input = { ...original }
  const requests: ResolveDocumentShareInput[] = []
  const prompts: boolean[] = []
  const data = await openProtected(
    input,
    async (p) => {
      requests.push({ ...p })
      if (p.password !== 'right') throw new CloudAPIError('Unlock', 403)
      return { resolution: { accessSecret: 'grant' } }
    },
    async (retry) => {
      prompts.push(retry)
      return retry ? 'right' : 'wrong'
    }
  )
  expect(data.resolution.accessSecret).toBe('grant')
  expect(prompts).toEqual([false, true])
  expect(requests).toEqual([
    original,
    { ...original, password: 'wrong' },
    { ...original, password: 'right' }
  ])
  expect(input).toEqual({ secret: 'grant' })
})
test('cancellation or throttling ends a challenge and keeps the original link intact', async () => {
  for (const status of [403, 404, 429]) {
    const input = { secret: 'original' }
    let attempts = 0
    await expect(
      openProtected(
        input,
        async () => {
          throw new CloudAPIError('Rejected', status)
        },
        async () => {
          attempts++
          return null
        }
      )
    ).rejects.toThrow(status === 403 ? 'cancelled' : 'Rejected')
    expect(attempts).toBe(status === 403 ? 1 : 0)
    expect(input).toEqual({ secret: 'original' })
  }
})
