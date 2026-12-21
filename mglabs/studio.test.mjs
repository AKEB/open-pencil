import { test, expect } from 'bun:test'

import { signedFixture } from './acceptance/studio-fixture.mjs'
import { studio } from './studio.mjs'

test('162 | company enables text plans without enabling file uploads, image editing or publication', async () => {
  const { flags } = await studio({}, false)
  expect(flags).toMatchObject({
    generation: true,
    kits: true,
    fonts: true,
    media: false,
    retouch: false,
    publish: false
  })
  await expect(
    studio({ VITE_MGLABS_INPAINT_ORIGIN: 'http://127.0.0.1:17865' }, false)
  ).rejects.toThrow()
})
test('161–165 | a branded deployment can require the complete studio and refuses a replaced signed catalogue', async () => {
  const env = await signedFixture()
  const { flags } = await studio(env, true)
  expect(flags).toMatchObject({
    catalog: true,
    generation: true,
    media: true,
    retouch: true,
    publish: true
  })
  expect(JSON.stringify(flags)).not.toContain(env.VITE_MGLABS_WIDGET_SIGNER)
  env.VITE_MGLABS_WIDGET_CATALOG = env.VITE_MGLABS_WIDGET_CATALOG.replace('Price', 'New')
  await expect(studio(env, true)).rejects.toThrow()
})

test('162 | a promised model is available on the first day and capped within the supported range', async () => {
  for (const quota of ['0', '-1', '5.5', 'NaN', '10001'])
    await expect(studio({ VITE_MGLABS_AI_DAILY_REQUESTS: quota }, false)).rejects.toThrow(/budget/)
  for (const quota of ['1', '10000'])
    expect((await studio({ VITE_MGLABS_AI_DAILY_REQUESTS: quota }, false)).flags.generation).toBe(
      true
    )
})
