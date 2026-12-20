// Generate an isolated pagination fixture, never using source files or live credentials.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.argv[2]
mkdirSync(dir, { mode: 0o700 })
const parts = Array.from({ length: 2099 }, (_, i) =>
  Buffer.from('design-' + i + '-' + 'x'.repeat(i % 4096))
)
const rows = parts.map((part, i) =>
  ['fixture/' + i, createHash('sha256').update(part).digest('base64'), part.length].join('|')
)
for (const [name, content] of [
  ['objects.list', rows.join('\n')],
  ['objects.bin', Buffer.concat(parts)],
  ['s3pw', randomBytes(24).toString('hex')]
]) {
  writeFileSync(join(dir, name), content, { mode: 0o600, flag: 'wx' })
}
