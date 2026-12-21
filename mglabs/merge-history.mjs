import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, link, unlink, rmdir } from 'node:fs/promises'

import * as v from 'valibot'

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hash = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
const choices = v.record(v.string(), v.picklist(['main', 'branch']))
const hashes = v.tuple([hash, hash, hash])
const field = v.object({ id: v.string(), field: v.string() })
export const readDecisions = (input) =>
  v.parse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.object({
        hashes,
        choices: v.optional(choices, {}),
        acceptSelectedFields: v.optional(v.boolean())
      })
    ),
    input
  )
const receipt = v.strictObject({
  schema: v.literal(1),
  time: v.string(),
  hashes,
  choices,
  changes: v.array(field),
  result: hash
})
const exclusive = { flag: 'wx', mode: 0o600, flush: true }
export async function recordMerge(output, inputs, selected, review, bytes, readLatest) {
  if (!output.endsWith('.fig') || review.conflicts.length) throw new Error('Unresolved review')
  const path = output + '.history/'
  const data = v.parse(receipt, {
    schema: 1,
    time: new Date().toISOString(),
    hashes: inputs.map(digest),
    choices: selected,
    changes: review.changes.map(({ id, field }) => ({ id, field })),
    result: digest(bytes)
  })
  await mkdir(path, { mode: 0o700 })
  // The exclusive history directory serializes reviewers targeting this output.
  const pending = path + 'pending.fig'
  let published = false
  try {
    await writeFile(path + 'before.fig', inputs[1], exclusive)
    await writeFile(path + 'review.json', JSON.stringify(data, null, 2), exclusive)
    await writeFile(pending, bytes, exclusive)
    if (readLatest) {
      const latest = (await readLatest()).map(digest)
      if (latest.length !== 3 || latest.some((h, i) => h !== data.hashes[i]))
        throw new Error('Inputs changed during review')
    }
    await link(pending, output)
    published = true
  } finally {
    const remove = async (name) => {
      try {
        await unlink(name)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    await remove(pending)
    if (!published) {
      await remove(path + 'before.fig')
      await remove(path + 'review.json')
      await rmdir(path)
    }
  }
}
async function checked(file) {
  if (!file.endsWith('.fig')) throw new Error('Expected reviewed .fig')
  const path = file + '.history/'
  const data = v.parse(
    v.pipe(v.string(), v.parseJson(), receipt),
    await readFile(path + 'review.json', 'utf8')
  )
  const before = await readFile(path + 'before.fig')
  if (digest(before) !== data.hashes[1] || digest(await readFile(file)) !== data.result)
    throw new Error('Review history or result changed')
  return { data, before }
}
export async function inspectMerge(file) {
  return (await checked(file)).data
}
export async function restoreMerge(file, destination) {
  if (!destination.endsWith('.fig')) throw new Error('Expected new .fig')
  await writeFile(destination, (await checked(file)).before, exclusive)
}
if (import.meta.main) {
  const [command, file, destination] = process.argv.slice(2)
  if (command === 'inspect')
    process.stdout.write(JSON.stringify(await inspectMerge(file), null, 2) + '\n')
  else if (command === 'restore') await restoreMerge(file, destination)
  else throw new Error('Expected inspect result.fig or restore result.fig copy.fig')
}
