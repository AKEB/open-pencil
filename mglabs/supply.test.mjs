import { test, expect } from 'bun:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { profile, inventory, verifyManifest } from './supply.mjs'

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

import { generateKeyPairSync, sign } from 'node:crypto'

test('T017 T019 | changing both a package and its checksum or replacing the company signing key does not authorize an update', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ format: 'pem', type: 'spki' })
  for (const suffix of [
    'windows-x64.exe',
    'windows-arm64.exe',
    'linux-x64.deb',
    'linux-x64.rpm',
    'linux-arm64.deb',
    'linux-arm64.rpm'
  ]) {
    const data = Buffer.from('a'.repeat(64) + '  ' + suffix + '\n')
    const signature = sign(null, data, privateKey)
    verifyManifest(data, signature, key)
    data[0] = 98
    expect(() => verifyManifest(data, signature, key)).toThrow('Untrusted')
    const replacement = sign(null, data, generateKeyPairSync('ed25519').privateKey)
    expect(() => verifyManifest(data, replacement, key)).toThrow('Untrusted')
  }
})
