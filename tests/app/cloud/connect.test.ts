import { expect, spyOn, test } from 'bun:test'

import { until } from '@vueuse/core'

import { fetchStub } from '@open-pencil/test-support/fetch'

import {
  cancelCloudConnect,
  cloudConnectAddress,
  cloudConnectKind,
  cloudConnectStep,
  openCloudConnect
} from '@/app/cloud/connect/flow'

import { cloudDiscoveryFixture } from '#tests/helpers/cloud/discovery'

test('MY.GAMES Cloud discovers the web workspace without a typed address', async () => {
  const origin = 'https://figma.vibe.mglabs.pro'
  const requests: string[] = []
  const fetch = spyOn(globalThis, 'fetch').mockImplementation(
    fetchStub(async (input) => {
      requests.push(input instanceof Request ? input.url : String(input))
      return Response.json({
        ...cloudDiscoveryFixture(origin),
        localEditor: false,
        authentication: { socialProviders: [], enterpriseSSO: true, enrollmentMode: 'open' }
      })
    })
  )
  try {
    openCloudConnect({ kind: 'mygames' })
    await until(cloudConnectStep).not.toBe('checking', { timeout: 1000 })
    expect(cloudConnectStep.value).toBe('sign-in')
    expect(cloudConnectAddress.value).toBe('')
    expect(requests).toEqual([origin + '/.well-known/openpencil'])
    openCloudConnect({ kind: 'self-hosted' })
    expect(cloudConnectKind.value).toBe('self-hosted')
    expect(cloudConnectStep.value).toBe('server')
  } finally {
    cancelCloudConnect()
    fetch.mockRestore()
  }
})
