// Runs before dependency installation, including in Git hooks.
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 })
const read = (path) => readFileSync(path, 'utf8')

function update(readFile, requested, write) {
  const root = JSON.parse(readFile('package.json'))
  const version = requested ?? root.version
  if (
    typeof version !== 'string' ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-beta\.[1-9]\d{0,3})?$/.test(version)
  )
    throw new Error('Expected X.Y.Z or X.Y.Z-beta.N, got ' + version)

  if (!write && version !== root.version)
    throw new Error(
      `Tag v${version} does not match package.json (${root.version}) in the tagged commit`
    )

  const changes = new Map()
  function replace(path, pattern, field = path) {
    const text = changes.get(path) ?? readFile(path)
    const match = pattern.exec(text)
    if (!match) throw new Error('Missing version in ' + field)
    if (match[2] !== version)
      changes.set(
        path,
        text.replace(pattern, (_, prefix) => prefix + version)
      )
  }

  const packages = root.workspaces.filter(
    (path) => path.startsWith('packages/') && path !== 'packages/docs'
  )
  if (!packages.includes('packages/core')) throw new Error('Missing packages/core workspace')
  for (const path of [
    'package.json',
    'desktop/tauri.conf.json',
    'desktop/tauri.mglabs.conf.json',
    ...packages.map((dir) => dir + '/package.json')
  ]) {
    const manifest = JSON.parse(readFile(path))
    if (typeof manifest.version !== 'string') throw new Error('Missing version in ' + path)
    replace(path, /^(  "version":\s*")([^"]*)/m)
  }
  for (const dir of packages) {
    if (!/^packages\/(?:cli-programs\/)?[a-z0-9-]+$/.test(dir))
      throw new Error('Unexpected workspace ' + dir)
    const pattern = new RegExp(
      '^(    "' + dir + '": \\{\\s*"name": "[^"]+",\\s*"version": ")([^"]*)',
      'm'
    )
    replace('bun.lock', pattern, 'bun.lock (' + dir + ')')
  }
  replace('desktop/Cargo.toml', /^(\[package\]\s*name = "open_pencil"\s*version = ")([^"]*)/m)
  replace('Cargo.lock', /^(\[\[package\]\]\s*name = "open_pencil"\s*version = ")([^"]*)/m)

  if (!write && changes.size)
    throw new Error(
      'Expected ' +
        version +
        ' in ' +
        [...changes.keys()].join(', ') +
        '. Run bun run version:sync and commit the result.'
    )
  for (const [path, text] of changes) writeFileSync(path, text)
  process.stdout.write('OpenPencil ' + version + ' OK (' + packages.length + ' workspaces)\n')
}

function checkTag(tag, oid) {
  if (!tag?.startsWith('v') || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid))
    throw new Error('Expected v* tag and Git object ID')
  const files = new Map()
  update(
    (path) => {
      if (!files.has(path)) files.set(path, git('show', oid + '^{commit}:' + path))
      return files.get(path)
    },
    tag.slice(1),
    false
  )
}

function main([command, arg, oid]) {
  switch (command) {
    case 'sync':
      return update(read, arg, true)
    case 'check':
      return update(read, undefined, false)
    case 'check-tag':
      return checkTag(arg, oid)
    case 'pre-push':
      for (const line of read(0).trim().split('\n')) {
        const [, hash, remote] = line.split(' ')
        if (remote?.startsWith('refs/tags/v') && !/^0+$/.test(hash))
          checkTag(remote.slice('refs/tags/'.length), hash)
      }
      return
    case 'install-hooks':
      // Configured hooks run alongside .git/hooks/pre-push (Git LFS).
      git(
        '-c',
        'hook.probe.command=true',
        '-c',
        'hook.probe.event=pre-push',
        'hook',
        'list',
        'pre-push'
      )
      // Never execute a checked-out branch's code when pushing unrelated refs.
      copyFileSync(
        new URL(import.meta.url),
        git('rev-parse', '--git-common-dir').trim() + '/openpencil-version.mjs'
      )
      git(
        'config',
        '--local',
        'hook.openpencil-version.command',
        'node "$(git rev-parse --git-common-dir)/openpencil-version.mjs" pre-push'
      )
      git('config', '--local', 'hook.openpencil-version.event', 'pre-push')
      return
    default:
      throw new Error('Expected sync, check, check-tag, pre-push or install-hooks')
  }
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
