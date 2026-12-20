// The operator supplies an explicit, chronological list of local snapshots for one audience.
import { readFile, realpath } from 'node:fs/promises'

import * as v from 'valibot'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { libraryAudit } from './approved-components.mjs'

const daySchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check((day) => new Date(day).toISOString().slice(0, 10) === day)
)
const snapshotSchema = v.strictObject({
  date: daySchema,
  files: v.pipe(
    v.array(v.pipe(v.string(), v.nonEmpty(), v.maxLength(4096))),
    v.nonEmpty(),
    v.maxLength(200)
  )
})
const seriesSchema = v.pipe(
  v.string(),
  v.maxLength(1000000),
  v.parseJson(),
  v.array(snapshotSchema),
  v.nonEmpty(),
  v.maxLength(120),
  v.check((list) => list.every((item, i) => !i || item.date > list[i - 1].date))
)
async function open(file) {
  return parseFigFile(await Bun.file(file).arrayBuffer())
}
export async function portfolio(source, policy, read = open) {
  const snapshots = v.parse(seriesSchema, source)
  const history = []
  for (const { date, files } of snapshots) {
    const paths = read === open ? await Promise.all(files.map((path) => realpath(path))) : files
    if (new Set(paths).size !== paths.length) throw new Error('Repeated snapshot')
    let aggregate
    for (const path of paths) {
      const { report, issues } = libraryAudit(await read(path), policy)
      const stale = issues.filter((issue) => issue.reason === 'stale-revision').length
      if (!aggregate) {
        aggregate = { date, documents: files.length, stale, ...report }
        continue
      }
      aggregate.total += report.total
      aggregate.approved += report.approved
      aggregate.stale += stale
      const libraries = aggregate.libraries
      report.libraries.forEach((library, i) => {
        const item = libraries[i]
        item.instances += library.instances
        library.counts.forEach((component, j) => {
          item.counts[j].instances += component.instances
        })
      })
    }
    history.push(aggregate)
  }
  return history
}
if (import.meta.main) {
  const [policy, file] = process.argv.slice(2)
  await initCodec()
  const result = await portfolio(await readFile(file, 'utf8'), await readFile(policy, 'utf8'))
  process.stdout.write(JSON.stringify(result) + '\n')
  const latest = result.at(-1)
  if (latest.total !== latest.approved) process.exitCode = 1
}
