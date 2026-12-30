import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual as same } from 'node:util'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

const fields = [
  'childIds',
  'name',
  'text',
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'opacity',
  'visible',
  'cornerRadius',
  'itemSpacing',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'fills',
  'strokes',
  'fontSize',
  'fontFamily',
  'fontWeight',
  'italic',
  'textAlignHorizontal',
  'textAlignVertical',
  'letterSpacing',
  'lineHeight',
  'textDecoration',
  'locked',
  'clipsContent',
  'strokeWeight',
  'status'
]
const structure = ['parentId', 'type']
const keys = [...fields, 'styleRuns', ...structure]
function richText(node) {
  return { text: node.text, styleRuns: node.styleRuns }
}
function reviewText({ a, b, c, id, changes, conflicts, choices, unused }) {
  const field = 'richText'
  const value = richText(c)
  if (same(richText(a), value) || same(richText(b), value)) return
  const key = id + '/' + field
  unused.delete(key)
  const selection = choices[key]
  if (selection === 'main') return
  if (selection !== undefined && selection !== 'branch') throw new Error('Invalid decision')
  if (!same(richText(a), richText(b)) && !selection) {
    conflicts.push({ id, field })
    return
  }
  const allowed = new Set([
    'fontStyle',
    'fontSize',
    'fontWeight',
    'italic',
    'textDecoration',
    'letterSpacing',
    'lineHeight',
    'fontFamily'
  ])
  if (value.styleRuns.some((run) => Object.keys(run.style).some((k) => !allowed.has(k)))) {
    conflicts.push({ id, field, unsupported: true })
    return
  }
  changes.push({ id, field, value })
}
import { digest, recordMerge, readDecisions } from './merge-history.mjs'

// A selective cherry-pick of reviewed fields. Always start with the main file as the destination.
function sameChildren(left, right) {
  const keys = new Set(left.childIds)
  return keys.size === right.childIds.length && right.childIds.every((id) => keys.has(id))
}
function structuralConflict(a, b, c, changed) {
  if (!a) return Boolean(c)
  if (!c) return Boolean(b)
  return !b && changed(a, c)
}
// Updating text also changes its automatic label. Keep explicit renames reviewable.
function coveredByTextChange(key, a, c, styled) {
  if (key === 'text' && styled) return true
  return key === 'name' && a.type === 'TEXT' && a.autoRename && c.autoRename && a.text !== c.text
}

function reviewFields({ id, a, b, c, unused, choices, conflicts, changes }) {
  const styled = a.type === 'TEXT' && (a.styleRuns.length > 0 || c.styleRuns.length > 0)
  if (styled) reviewText({ a, b, c, id, changes, conflicts, choices, unused })
  for (const key of fields) {
    if (coveredByTextChange(key, a, c, styled)) continue
    if (same(a[key], c[key]) || same(b[key], c[key])) continue
    const decision = id + '/' + key
    unused.delete(decision)
    const selection = Object.hasOwn(choices, decision) ? choices[decision] : undefined
    if (selection === 'main') continue
    if (selection !== undefined && selection !== 'branch') throw new Error('Invalid decision')
    if (!same(a[key], b[key])) {
      if (selection !== 'branch') {
        conflicts.push({ id, field: key })
        continue
      }
    }
    if (key === 'text' && [a, b, c].some((node) => node.type !== 'TEXT' || node.styleRuns.length)) {
      conflicts.push({ id, field: key, unsupported: true })
      continue
    }
    if ((key === 'fills' || key === 'strokes') && c[key].some((p) => p.type !== 'SOLID')) {
      conflicts.push({ id, field: key, unsupported: true })
      continue
    }
    changes.push({ id, field: key, value: c[key] })
  }
}

function specs(node) {
  const entries = new Map()
  for (const item of node.pluginData) {
    if (item.pluginId !== 'mglabs-handoff' || !item.key.startsWith('specification:')) continue
    if (entries.has(item.key)) throw new Error('Duplicate requirement')
    entries.set(item.key, item.value)
  }
  return entries
}
function reviewSpecs({ a, b, c, id, choices, unused, changes, conflicts }) {
  const before = specs(a),
    primary = specs(b),
    incoming = specs(c)
  for (const field of new Set([...before.keys(), ...incoming.keys()])) {
    const value = incoming.get(field) ?? null
    const old = before.get(field) ?? null
    const current = primary.get(field) ?? null
    if (value === old || value === current) continue
    const key = id + '/' + field
    const decision = choices[key]
    unused.delete(key)
    if (decision === 'main') continue
    if (decision !== undefined && decision !== 'branch') throw new Error('Invalid decision')
    if (old !== current && !decision) conflicts.push({ id, field })
    else changes.push({ id, field, value })
  }
}
function applySpec(graph, id, key, value) {
  const node = graph.getNode(id)
  const data = node.pluginData.filter(
    (item) => item.pluginId !== 'mglabs-handoff' || item.key !== key
  )
  if (value !== null) data.push({ pluginId: 'mglabs-handoff', key, value })
  graph.updateNode(id, { pluginData: data })
}
function readField(node, field) {
  if (field.startsWith('specification:')) return specs(node).get(field) ?? null
  return field === 'richText' ? richText(node) : node?.[field]
}
// Move existing layers only when neither container has been structurally
// edited on main. Leave additions, deletion and competing moves for review.
function movedNodes(base, branch, ids) {
  const moved = []
  for (const id of ids) {
    const original = base.getNode(id),
      copy = branch.getNode(id)
    if (original && copy && original.parentId !== copy.parentId) moved.push(id)
  }
  return moved
}
function reviewedMove(base, main, branch, ids) {
  const moved = movedNodes(base, branch, ids)
  if (moved.length !== 1) return
  const [id] = moved
  const before = base.getNode(id),
    current = main.getNode(id),
    after = branch.getNode(id)
  if (
    !current ||
    current.parentId !== before.parentId ||
    current.type !== after.type ||
    current.type !== before.type ||
    !['TEXT', 'RECTANGLE', 'ELLIPSE', 'VECTOR', 'LINE'].includes(after.type)
  )
    return
  const from = before.parentId,
    to = after.parentId
  for (const container of [from, to]) {
    const a = base.getNode(container),
      b = main.getNode(container),
      c = branch.getNode(container)
    if (
      !a ||
      !b ||
      !c ||
      [a, b, c].some((n) => n.type !== 'FRAME' || n.layoutMode !== 'NONE') ||
      !same(a.childIds, b.childIds) ||
      a.parentId !== b.parentId ||
      a.parentId !== c.parentId ||
      !same(
        a.childIds.filter((child) => child !== id),
        c.childIds.filter((child) => child !== id)
      )
    )
      return
  }
  if (before.x !== current.x || before.y !== current.y) return
  return {
    id,
    from,
    to,
    index: branch.getNode(to).childIds.indexOf(id),
    source: [...main.getNode(from).childIds],
    destination: [...main.getNode(to).childIds]
  }
}

export function review(base, main, branch, choices = {}) {
  if (!choices || typeof choices !== 'object' || Array.isArray(choices))
    throw new Error('Invalid decisions')
  const unused = new Set(Object.keys(choices))
  const ids = new Set(
    [base, main, branch].flatMap((graph) => Array.from(graph.getAllNodes(), (n) => n.id))
  )
  const changes = [],
    conflicts = []
  const move = reviewedMove(base, main, branch, ids)
  if (move) changes.push({ id: move.id, field: 'parentId', value: move.to, move })
  for (const id of ids) {
    const a = base.getNode(id),
      b = main.getNode(id),
      c = branch.getNode(id)
    const changed = (left, right) => keys.some((key) => !same(left[key], right[key]))
    if (!a || !b || !c) {
      if (structuralConflict(a, b, c, changed))
        conflicts.push({ id, field: 'existence', structural: true })
      continue
    }
    if (id === base.rootId) reviewSpecs({ a, b, c, id, choices, unused, changes, conflicts })
    if (!changed(a, c)) continue
    if (move && [move.from, move.to, move.id].includes(id)) {
      reviewFields({
        id,
        a,
        b,
        c: { ...c, childIds: a.childIds },
        unused,
        choices,
        conflicts,
        changes
      })
      continue
    }
    if (
      !sameChildren(a, c) ||
      !sameChildren(a, b) ||
      structure.some((k) => !same(a[k], c[k]) || !same(a[k], b[k]))
    ) {
      conflicts.push({ id, field: 'structure', structural: true })
      continue
    }
    reviewFields({ id, a, b, c, unused, choices, conflicts, changes })
  }
  if (unused.size) throw new Error('Unknown or stale field decision')
  const expected = changes.map(({ id, field }) =>
    structuredClone(readField(main.getNode(id), field))
  )
  return { changes, conflicts, expected }
}
function verifyFields(b, result) {
  for (const [i, { id, field }] of result.changes.entries()) {
    const node = b.getNode(id)
    if (!node || !same(readField(node, field), result.expected[i]))
      throw new Error('Stale field ' + field)
  }
}
export async function mergeReviewed(mainBytes, result) {
  if (result.conflicts.length) throw new Error('Unresolved conflicts')
  const b = await parseFigFile(Uint8Array.from(mainBytes).buffer)
  verifyFields(b, result)
  for (const { id, field, value, move } of result.changes)
    if (field === 'parentId') {
      if (
        !move ||
        b.getNode(id)?.parentId !== move.from ||
        !same(b.getNode(move.from)?.childIds, move.source) ||
        !same(b.getNode(value)?.childIds, move.destination)
      )
        throw new Error('Stale containers')
      b.insertChildAt(id, value, move.index)
    } else if (field.startsWith('specification:')) applySpec(b, id, field, value)
    else if (field === 'childIds') {
      const parent = b.getNode(id)
      if (!parent || !sameChildren(parent, { childIds: value })) throw new Error('Stale children')
      value.forEach((child, index) => {
        if (parent.childIds[index] !== child) b.insertChildAt(child, id, index)
      })
    } else if (field === 'richText')
      b.updateNode(id, { ...structuredClone(value), derivedTextGlyphs: null })
    else
      b.updateNode(
        id,
        field === 'text'
          ? { text: value, derivedTextGlyphs: null }
          : { [field]: structuredClone(value) }
      )
  const exported = await exportFigFile(b)
  const reopened = await parseFigFile(exported.slice().buffer)
  for (const { id, field, value } of result.changes)
    if (!same(readField(reopened.getNode(id), field), value))
      throw new Error('Field changed on save: ' + field)

  return exported
}
if (import.meta.main) {
  const [original, head, branch, decision, output] = process.argv.slice(2)
  const paths = [original, head, branch]
  if (!paths.every((p) => p?.endsWith('.fig')))
    throw new Error('Expected base.fig main.fig branch.fig [decisions.json new.fig]')
  await initCodec()
  const read = async () => Promise.all(paths.map((p) => readFile(p)))
  const bytes = await read()
  const hashes = bytes.map(digest)
  const [a, b, c] = await Promise.all(
    bytes.map((data) => parseFigFile(Uint8Array.from(data).buffer))
  )
  const decisions = decision ? readDecisions(await readFile(decision, 'utf8')) : {}
  if (decision && !same(hashes, decisions.hashes)) throw new Error('Review is stale')
  const result = review(a, b, c, decisions.choices)
  process.stdout.write(
    String(
      JSON.stringify({
        hashes,
        scope: [...fields, 'richText', 'specification:*'],
        changes: result.changes.map(({ id, field }) => ({ id, field })),
        conflicts: result.conflicts,
        choices: {}
      })
    ) + '\n'
  )
  if (output) {
    if (
      !output.endsWith('.fig') ||
      result.conflicts.length ||
      decisions.acceptSelectedFields !== true
    )
      throw new Error('Resolve conflicts and approve the field list')
    const exported = await mergeReviewed(bytes[1], result)
    await recordMerge(output, bytes, decisions.choices, result, exported, read)
  }
}
