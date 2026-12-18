import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const script = join(import.meta.dir, '../src/release-version.mjs')

test('sync and outgoing v tags use the same version across manifests and locks', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-version-'))
  const write = (path: string, text: string) => writeFileSync(join(cwd, path), text)
  const read = (path: string) => readFileSync(join(cwd, path), 'utf8')
  const run = (...cmd: string[]) => {
    const result = Bun.spawnSync(cmd, { cwd })
    if (result.exitCode) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim()
  }
  const version = (...args: string[]) => run('node', script, ...args)
  try {
    mkdirSync(join(cwd, 'desktop'))
    mkdirSync(join(cwd, 'packages/core'), { recursive: true })
    const manifest = '{\n  "version": "1.2.3"\n}'
    write(
      'package.json',
      JSON.stringify({ version: '1.2.3', workspaces: ['packages/core'] }, null, 2)
    )
    write('packages/core/package.json', manifest)
    write('desktop/tauri.conf.json', manifest)
    write('desktop/tauri.mglabs.conf.json', manifest)
    write(
      'bun.lock',
      '{\n    "packages/core": {\n      "name": "core",\n      "version": "1.2.3"\n    }\n}'
    )
    const crate = 'name = "open_pencil"\nversion = "1.2.3"\n'
    write('desktop/Cargo.toml', '[package]\n' + crate)
    write(
      'Cargo.lock',
      '[[package]]\n' + crate + '[[package]]\nname = "other"\nversion = "1.2.3"\n'
    )
    version('sync', '1.2.4-beta.1')
    version('check')
    expect(read('Cargo.lock')).toContain('name = "other"\nversion = "1.2.3"')
    expect(read('bun.lock')).toContain('1.2.4-beta.1')
    run('git', 'init', '-q')
    run('git', 'add', '.')
    run(
      'git',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qm',
      'test'
    )
    const sha = run('git', 'rev-parse', 'HEAD')
    write('desktop/tauri.mglabs.conf.json', manifest)
    expect(() => version('check')).toThrow('desktop/tauri.mglabs.conf.json')
    version('check-tag', 'v1.2.4-beta.1', sha)
    expect(() => version('check-tag', 'v1.2.3', sha)).toThrow('does not match')
    expect(() => version('check-tag', 'vbad', sha)).toThrow('Expected X.Y.Z')
    version('sync')
    version('check')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
