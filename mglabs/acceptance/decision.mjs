import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

import { loadChecklist } from './evidence.mjs'
const text = v.pipe(v.string(), v.trim(), v.nonEmpty())
const criteria = v.strictObject({
  group: text,
  rollbackOwner: text,
  reviewBy: v.pipe(v.string(), v.isoTimestamp()),
  modules: v.pipe(
    v.array(v.pipe(v.number(), v.integer(), v.minValue(175), v.maxValue(185))),
    v.minLength(1)
  ),
  incidents: v.array(v.picklist(['lost-edit', 'revoked-access', 'duplicate-order'])),
  cycle: v.nullable(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)))
})
export function decide(list, definition, now = Date.now()) {
  const { group, modules, rollbackOwner, reviewBy, incidents, cycle } = v.parse(
    criteria,
    definition
  )
  const blockers = [...incidents]
  if (!cycle) blockers.push('missing-end-to-end-report')
  if (!(Date.parse(reviewBy) > now)) blockers.push('review-expired')
  const needed = list.items.filter((row) => row.priority === 'P0' || modules.includes(row.stage))
  if (
    !needed.some((row) => row.priority === 'P0') ||
    modules.some((id) => !needed.some((row) => row.stage === id))
  )
    throw new Error('Incomplete coverage')
  const gaps = []
  for (const row of needed) {
    const last = row.history.at(-1)
    if (
      !last ||
      last.environment !== 'target' ||
      last.outcome !== 'passed' ||
      !(Date.parse(last.at) <= now)
    ) {
      gaps.push({
        id: row.id,
        owner: row.owner,
        reason: last ? last.environment + '/' + last.outcome : 'missing'
      })
    }
  }
  return {
    build: list.build,
    group,
    modules,
    rollbackOwner,
    reviewBy,
    cycle,
    required: needed.length,
    blockers,
    gaps,
    decision: blockers.length || gaps.length ? 'STOP' : 'READY FOR REVIEW'
  }
}
if (import.meta.main) {
  const [file, receipt, group, journal] = process.argv.slice(2)
  const list = await loadChecklist(file, receipt, journal)
  if (list.items.length !== 386 || list.items.filter((r) => r.priority === 'P0').length !== 73)
    throw new Error('Expected the complete post-0.21 matrix')
  const report = decide(
    list,
    v.parse(v.pipe(v.string(), v.parseJson(), criteria), await readFile(group, 'utf8'))
  )
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  if (report.decision === 'STOP') process.exitCode = 2
}
