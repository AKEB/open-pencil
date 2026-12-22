import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { repoPath } from '@open-pencil/test-support/paths'

import { studio } from '../studio.mjs'
import { signedFixture } from './studio-fixture.mjs'

const { settings, flags } = await studio(await signedFixture(), true)
assert.ok(Object.values(flags).every(Boolean))
const build = Bun.spawn(['bun', 'run', 'build:cloud'], {
  env: {
    ...process.env,
    ...settings,
    MGLABS_STUDIO_BUILD: 'fixture',
    VITE_MGLABS_DEPLOYMENT_NAME: 'Pilot Studio'
  },
  stdout: 'inherit',
  stderr: 'inherit'
})
assert.equal(await build.exited, 0)
const profile = JSON.parse(await readFile(repoPath('dist-studio-qa/mglabs-profile.json'), 'utf8'))
assert.match(
  await readFile(repoPath('dist-studio-qa/index.html'), 'utf8'),
  /<title>Pilot Studio<\/title>/
)
assert.match(await readFile(repoPath('LICENSE'), 'utf8'), /MIT License/)
assert.match(
  await readFile(repoPath('packages/cloud/LICENSE'), 'utf8'),
  /Apache License\s+Version 2.0/
)
assert.ok((await readFile(repoPath('dist-studio-qa/THIRD-PARTY-NOTICES.md'), 'utf8')).length > 100)
process.stdout.write(
  'T006 T007 | MIT editor, Apache 2.0 Cloud, notices and Pilot Studio title confirmed\n'
)
assert.equal(profile.target, 'cloud')
assert.deepEqual(profile.features, flags)
process.stdout.write(JSON.stringify(profile) + '\n')
