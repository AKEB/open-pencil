import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

const keySchema = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(256))
const librarySchema = v.strictObject({
  key: keySchema,
  name: keySchema,
  revision: v.optional(keySchema),
  components: v.pipe(
    v.array(keySchema),
    v.nonEmpty(),
    v.maxLength(10000),
    v.check((keys) => new Set(keys).size === keys.length)
  )
})
const policySchema = v.pipe(
  v.string(),
  v.maxLength(2000000),
  v.parseJson(),
  v.array(librarySchema),
  v.nonEmpty(),
  v.maxLength(200),
  v.check((list) => new Set(list.map((row) => row.key)).size === list.length)
)
export function libraryAudit(graph, raw) {
  const policy = v.parse(policySchema, raw)
  const approved = new Map(
    policy.map((item) => [item.key, new Map(item.components.map((key) => [key, 0]))])
  )
  const revisions = new Map(policy.map((item) => [item.key, item.revision]))
  const issues = []
  let total = 0
  const pending = graph.getPages().slice()
  while (pending.length) {
    const node = pending.pop()
    if (!node.visible || node.internalOnly || ['COMPONENT', 'COMPONENT_SET'].includes(node.type))
      continue
    if (node.type !== 'INSTANCE') {
      for (const child of graph.getChildren(node.id)) pending.push(child)
      continue
    }
    total++
    const source = node.componentId && graph.getNode(node.componentId)
    const identity = source && source.librarySource?.identity
    const counts = identity && approved.get(identity.libraryId)
    if (!counts) issues.push({ id: node.id, reason: 'unapproved-library' })
    else if (!counts.has(identity.assetKey))
      issues.push({ id: node.id, reason: 'unapproved-component' })
    else if (
      revisions.has(identity.libraryId) &&
      revisions.get(identity.libraryId) &&
      identity.revisionId !== revisions.get(identity.libraryId)
    )
      issues.push({ id: node.id, reason: 'stale-revision' })
    else counts.set(identity.assetKey, counts.get(identity.assetKey) + 1)
  }
  const libraries = policy.map(({ key, name }) => {
    const counts = Array.from(approved.get(key), ([key, instances]) => ({ key, instances }))
    return { key, name, counts, instances: counts.reduce((sum, item) => sum + item.instances, 0) }
  })
  return { report: { total, approved: total - issues.length, libraries }, issues }
}
if (import.meta.main) {
  const [policy, file] = process.argv.slice(2)
  await initCodec()
  const graph = await parseFigFile(await Bun.file(file).arrayBuffer())
  const result = libraryAudit(graph, await readFile(policy, 'utf8'))
  process.stdout.write(JSON.stringify(result) + '\n')
  if (result.issues.length) process.exitCode = 1
}
