import { test, expect } from 'bun:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { profile, inventory } from './supply.mjs'

test('a prototype author can use the base build without exposing any credentials', () => {
  expect(profile({ VITE_MGLABS_PROTOTYPE_EDIT: 'on', SECRET: 'hidden' })).toEqual({
    PROTOTYPE_EDIT: true,
    TEAM_FONTS: false,
    AI_LOCAL_ONLY: false
  })
  expect(() => profile({})).toThrow()
  expect(() =>
    profile({ VITE_MGLABS_PROTOTYPE_EDIT: 'on', VITE_MGLABS_AI_LOCAL_ONLY: 'yes' })
  ).toThrow()
})
test('publishing refuses an altered installer or a missing operating system', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'delivery-'))
  const name = 'OpenPencil-MGLabs_1_windows-x64.exe'
  try {
    await writeFile(
      join(dir, 'SHA256SUMS'),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  ' + name
    )
    await writeFile(join(dir, name), '')
    await expect(inventory(dir, '1')).rejects.toThrow('Missing')
    await writeFile(join(dir, name), 'changed')
    await expect(inventory(dir, '1')).rejects.toThrow('Mismatch')
  } finally {
    await rm(dir, { recursive: true })
  }
})
