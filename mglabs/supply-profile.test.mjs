import { test, expect } from 'bun:test'

import { capabilities } from '../vite/mglabs-profile'
const base = { VITE_MGLABS_PROTOTYPE_EDIT: 'on' }
test('148 | a fresh installation supports authoring and has no implicit model, site or company trust', () => {
  const info = capabilities({ ...base, INTERNAL_PASSWORD: 'private' }, 'cloud')
  expect(info).toMatchObject({
    prototype: true,
    fonts: false,
    generation: false,
    retouch: false,
    catalog: false,
    publish: false
  })
  expect(JSON.stringify(info)).not.toContain('private')
})
test('148 | a desktop operator cannot promise the browser font store', () => {
  expect(capabilities({ ...base, VITE_MGLABS_TEAM_FONTS: 'on' }, 'desktop').fonts).toBe(false)
})
test('148 | fail the build before allowing a partial catalogue, a misdirected photo or publication with embedded credentials', () => {
  for (const extra of [
    { VITE_MGLABS_WIDGET_SIGNER: 'key' },
    { VITE_MGLABS_AI_ALLOW_MEDIA: 'on' },
    { VITE_MGLABS_INPAINT_ORIGIN: 'https://external.example' },
    { VITE_MGLABS_SITE_ORIGIN: 'https://author:password@site.example' }
  ])
    expect(() => capabilities({ ...base, ...extra }, 'cloud')).toThrow()
})
test('148 | refusing a build with a missing required workflow prevents a silent downgrade', () => {
  expect(() =>
    capabilities({ ...base, VITE_MGLABS_REQUIRED: 'prototype,retouch' }, 'cloud')
  ).toThrow(/retouch/)
})
