import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

const text = v.pipe(v.string(), v.trim(), v.nonEmpty())
const id = v.pipe(v.string(), v.regex(/^[FT][0-9]{3}$/))
const digest = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const criterion = v.strictObject({
  id,
  name: text,
  priority: v.picklist(['P0', 'P1', 'P2']),
  stage: v.pipe(v.number(), v.integer(), v.minValue(167), v.maxValue(186)),
  expected: text,
  owner: text
})
const observation = v.strictObject({
  id,
  build: digest,
  scenario: digest,
  environment: v.picklist(['lab', 'target']),
  outcome: v.picklist(['passed', 'failed', 'skipped']),
  device: text,
  actor: text,
  observed: text,
  log: digest,
  at: v.pipe(v.string(), v.isoTimestamp())
})
export function checklist(requirements, installation) {
  const build = hash(installation)
  const items = v.parse(v.array(criterion), requirements)
  const index = new Map(
    items.map((r) => [r.id, { ...r, build, scenario: hash(JSON.stringify(r)), history: [] }])
  )
  if (!index.size || index.size !== items.length) throw new Error('Empty or duplicate criteria')
  return {
    build,
    items: [...index.values()],
    record(input) {
      const event = v.parse(observation, input)
      const item = index.get(event.id)
      if (!item) throw new Error('Unknown criterion')
      if (event.build !== build || event.scenario !== item.scenario) return false
      if (item.history.length && Date.parse(item.history.at(-1).at) >= Date.parse(event.at))
        throw new Error('Out of order evidence')
      item.history.push(event)
      return true
    }
  }
}
/** Counts lab observations separately from the target gate. Require the actual log bytes for each code. */
export async function auditPilot(list, readLog, now = Date.now()) {
  const items = list.items.filter((row) => row.priority === 'P0')
  if (!items.length) throw new Error('Missing P0')
  const gaps = []
  for (const row of items) {
    const last = row.history.at(-1)
    let reason
    if (!last) reason = 'missing'
    else if (last.environment !== 'lab' || last.outcome !== 'passed')
      reason = last.environment + '/' + last.outcome
    else if (Date.parse(last.at) > now) reason = 'future'
    else {
      const data = await readLog(row.id, last.log)
      if (!data?.length || hash(data) !== last.log) reason = 'journal-mismatch'
    }
    if (reason) gaps.push({ id: row.id, owner: row.owner, reason })
  }
  return {
    build: list.build,
    required: items.length,
    observed: items.length - gaps.length,
    gaps,
    environment: 'lab'
  }
}
export async function loadChecklist(criteria, receipt, journal) {
  const list = checklist(
    v.parse(
      v.pipe(v.string(), v.parseJson(), v.array(criterion)),
      await readFile(criteria, 'utf8')
    ),
    await readFile(receipt)
  )
  if (journal)
    for (const line of (await readFile(journal, 'utf8')).split(/\r?\n/)) {
      if (line.trim()) list.record(v.parse(v.pipe(v.string(), v.parseJson(), observation), line))
    }
  return list
}
if (import.meta.main)
  process.stdout.write(
    JSON.stringify(await loadChecklist(...process.argv.slice(2)), null, 2) + '\n'
  )
