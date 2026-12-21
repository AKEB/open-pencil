import { isEqual } from 'es-toolkit'
import * as Y from 'yjs'

import type { SceneNode } from '@open-pencil/scene-graph'
import { siblingOrderKeys } from '@open-pencil/scene-graph/order-keys'

import { writeRecord, type YFields } from './records'

type Rule = SceneNode['prototypeRules'][number]
const prefix = 'interaction:'
export function ruleField(key: string) {
  return key.startsWith(prefix)
}

// Entries live directly on the node. Concurrent first additions must not race to
// install a new container. Removing the entry also removes any concurrent edits
// to its nested map, while changing its position never replaces its actions.
export function readRules(entries: Iterable<[string, unknown]>) {
  const result: { key: string; position: string; rule: Rule }[] = []
  for (const [key, entry] of entries) {
    if (!ruleField(key) || !(entry instanceof Y.Map)) continue
    const { position, ...rule } = entry.toJSON()
    if (
      typeof rule.trigger !== 'string' ||
      !Array.isArray(rule.actions) ||
      typeof position !== 'string'
    )
      continue
    result.push({ key, position, rule: rule as Rule })
  }
  return result.sort((a, b) =>
    a.position === b.position ? (a.key < b.key ? -1 : 1) : (a.position < b.position ? -1 : 1)
  )
}

export function writeRules(target: YFields, rules: Rule[]) {
  const old = readRules(
    Array.from(target.keys())
      .filter(ruleField)
      .map((key) => [key, target.get(key)] as [string, unknown])
  )
  const remaining = new Set(old.map((item) => item.key))
  const next = rules.map((rule) => {
    const match = old.find(
      (item) =>
        remaining.has(item.key) &&
        (rule.ruleId
          ? item.rule.ruleId === rule.ruleId
          : (rule.slot !== undefined
            ? item.rule.slot === rule.slot
            : isEqual(item.rule, rule)))
    )
    const key = match?.key ?? prefix + crypto.randomUUID()
    remaining.delete(key)
    return { key, rule, position: match?.position }
  })
  for (const key of remaining) target.delete(key)
  const positions = siblingOrderKeys(
    next.map((n) => n.position),
    { suffix: () => crypto.randomUUID() }
  )
  for (const [i, item] of next.entries()) {
    const existing = target.get(item.key)
    const entry = existing instanceof Y.Map ? existing : new Y.Map<unknown>()
    if (entry !== existing) target.set(item.key, entry)
    writeRecord(entry, { ...item.rule, position: positions[i] })
  }
}
