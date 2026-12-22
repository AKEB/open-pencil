import { readFile } from 'node:fs/promises'

import * as v from 'valibot'
const id = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(160))
const parts = ['original', 'thumbnail', 'revision', 'backup']
const copy = v.strictObject({
  kind: v.picklist(parts),
  store: id,
  zone: id,
  checksum: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  removedAt: v.optional(v.pipe(v.string(), v.isoTimestamp()))
})
const entry = v.strictObject({
  project: id,
  policy: v.strictObject({ primary: id, backup: id }),
  purgeBy: v.optional(v.pipe(v.string(), v.isoTimestamp())),
  copies: v.pipe(v.array(copy), v.minLength(1))
})
export function placement(input, now = Date.now()) {
  const { project, policy, purgeBy, copies } = v.parse(entry, input)
  const violations = []
  const zones = new Map()
  const counts = {}
  for (const kind of parts) {
    const found = copies.filter((item) => item.kind === kind)
    if (!found.length) violations.push('missing-' + kind)
    counts[kind] = found.length
    for (const item of found) {
      if (zones.has(item.store) && zones.get(item.store) !== item.zone)
        violations.push('conflicting-store')
      zones.set(item.store, item.zone)
      if (item.zone !== policy[kind === 'backup' ? 'backup' : 'primary'])
        violations.push('wrong-zone-' + kind)
      if (item.removedAt && Date.parse(item.removedAt) > now) violations.push('future-removal')
      if (!purgeBy && item.removedAt) violations.push('missing-live-' + kind)
      if (
        purgeBy &&
        Date.parse(purgeBy) <= now &&
        (!item.removedAt || Date.parse(item.removedAt) > Date.parse(purgeBy))
      )
        violations.push('late-removal-' + kind)
    }
  }
  const backups = new Set(copies.filter((c) => c.kind === 'backup').map((c) => c.checksum))
  if (copies.some((c) => c.kind !== 'backup' && !backups.has(c.checksum)))
    violations.push('missing-backup')
  return { project, counts, violations: [...new Set(violations)], zones: Object.fromEntries(zones) }
}
if (import.meta.main) {
  const report = placement(
    v.parse(v.pipe(v.string(), v.parseJson(), entry), await readFile(process.argv[2], 'utf8'))
  )
  process.stdout.write(JSON.stringify(report) + '\n')
  if (report.violations.length) process.exitCode = 2
}
