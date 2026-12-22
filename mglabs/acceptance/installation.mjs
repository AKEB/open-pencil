import assert from 'node:assert/strict'

const core = ['prototype', 'inspect', 'compare', 'play', 'assets']
const studio = ['generation', 'fonts', 'kits']
const extras = ['media', 'retouch', 'publish', 'catalog']
export function checkInstallation(profile, kind, version) {
  assert.ok(['standard', 'studio'].includes(kind), 'Specify standard or studio')
  assert.equal(profile.target, 'cloud')
  assert.equal(profile.version, version, 'Unexpected version')
  assert.deepEqual(profile.licenses, { editor: 'MIT', cloud: 'Apache-2.0' })
  const flags = profile.features
  for (const key of core) assert.equal(flags[key], true, 'Required: ' + key)
  for (const key of studio)
    assert.equal(flags[key], kind === 'studio', 'Unexpected setting: ' + key)
  for (const key of extras) {
    assert.equal(typeof flags[key], 'boolean', 'Missing setting: ' + key)
    if (kind === 'standard') assert.equal(flags[key], false, 'Unexpected setting: ' + key)
  }
  assert.equal(Object.keys(flags).length, core.length + studio.length + extras.length)
  assert.ok(!flags.retouch || flags.media, 'Retouch requires media')
  return Object.entries({
    fonts: 'team-fonts',
    generation: 'local-model',
    kits: 'form-kits',
    retouch: 'local-photo',
    catalog: 'signed-catalog',
    publish: 'site-publisher'
  })
    .filter(([key]) => flags[key])
    .map(([, service]) => service)
}
