import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function profile(env) {
  const settings = {}
  for (const key of ['PROTOTYPE_EDIT', 'TEAM_FONTS', 'AI_LOCAL_ONLY']) {
    const value = env['VITE_MGLABS_' + key] ?? 'off'
    if (!['on', 'off'].includes(value)) throw new Error('Invalid ' + key)
    settings[key] = value === 'on'
  }
  if (!settings.PROTOTYPE_EDIT) throw new Error('Prototype editing must be enabled')
  return settings
}

export async function inventory(folder, version) {
  const entries = (await readFile(join(folder, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/)
  const required = new Set([
    'windows-x64.exe',
    'windows-arm64.exe',
    'macos-intel.dmg',
    'macos-apple-silicon.dmg',
    ...['arm64', 'x64'].flatMap((cpu) => ['deb', 'rpm'].map((ext) => 'linux-' + cpu + '.' + ext))
  ])
  const artifacts = []
  for (const line of entries) {
    const [, expected, name] = /^([a-f0-9]{64})  ([\w.-]+)$/.exec(line) ?? []
    const prefix = 'OpenPencil-MGLabs_' + version + '_'
    if (!name?.startsWith(prefix) || !required.delete(name.slice(prefix.length)))
      throw new Error('Unexpected or duplicate installer')
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(folder, name))) hash.update(chunk)
    if (hash.digest('hex') !== expected) throw new Error('Mismatch ' + name)
    artifacts.push({ name, sha256: expected })
  }
  if (required.size) throw new Error('Missing ' + [...required].join(', '))
  return { version, licenses: { editor: 'MIT', cloud: 'Apache-2.0' }, artifacts }
}
if (import.meta.main) {
  const folder = process.argv[2]
  const version = (await import('../package.json', { with: { type: 'json' } })).default.version
  process.stdout.write(
    JSON.stringify(folder ? await inventory(folder, version) : profile(process.env), null, 2) + '\n'
  )
}
