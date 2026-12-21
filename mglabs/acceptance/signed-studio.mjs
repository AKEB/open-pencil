import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { repoPath } from '@open-pencil/test-support/paths'

import { studio } from '../studio.mjs'
import { signedFixture } from './studio-fixture.mjs'

const { settings, flags } = await studio(await signedFixture(), true)
assert.ok(Object.values(flags).every(Boolean))
const build = Bun.spawn(['bun', 'run', 'build:cloud'], {
  env: { ...process.env, ...settings, MGLABS_STUDIO_BUILD: 'fixture' },
  stdout: 'inherit',
  stderr: 'inherit'
})
assert.equal(await build.exited, 0)
const profile = JSON.parse(await readFile(repoPath('dist-studio-qa/mglabs-profile.json'), 'utf8'))
assert.equal(profile.target, 'cloud')
assert.deepEqual(profile.features, flags)
process.stdout.write(JSON.stringify(profile) + '\n')
