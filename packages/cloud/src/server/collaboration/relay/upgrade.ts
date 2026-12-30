import * as v from 'valibot'
import * as Y from 'yjs'

import { TREE_FORMAT } from '@open-pencil/collab'

const targetFormat = 7
const entrySchema = v.object({ pluginId: v.string(), key: v.string(), value: v.string() })
/** Convert only Stage 7 snapshots. Keep the original v1 log and append one atomic delta. */
export function upgradeRoom(snapshot: Uint8Array | null, updates: Uint8Array[]) {
  const parts = snapshot ? [snapshot, ...updates] : updates
  // Skip unrelated Yjs documents without tree metadata.
  const marker = new TextEncoder().encode('treeFormat')
  function hasMarker(bytes: Uint8Array) {
    for (
      let i = bytes.indexOf('t'.charCodeAt(0));
      i >= 0;
      i = bytes.indexOf('t'.charCodeAt(0), i + 1)
    ) {
      if (marker.every((b, j) => bytes[i + j] === b)) return true
    }
    return false
  }
  if (!parts.some(hasMarker)) return undefined
  const doc = new Y.Doc({ gc: false })
  try {
    for (const part of parts) Y.applyUpdate(doc, part)
    const meta = doc.getMap('meta')
    const format = meta.get('treeFormat')
    if (typeof format === 'number' && format >= targetFormat && format <= TREE_FORMAT)
      return undefined
    if (format !== 6 || doc.store.pendingStructs || doc.store.pendingDs)
      throw new Error('Incompatible or incomplete collaboration snapshot')
    const before = Y.encodeStateVector(doc)
    doc.transact(() => {
      for (const node of doc.getMap<Y.Map<unknown>>('nodes').values()) {
        const data = node.get('pluginData')
        if (!Array.isArray(data)) continue
        const keep = data.filter((item) => {
          const parsed = v.safeParse(entrySchema, item)
          if (
            !parsed.success ||
            parsed.output.pluginId !== 'mglabs-handoff' ||
            !parsed.output.key.startsWith('note:')
          )
            return true
          const field = 'handoff:' + parsed.output.key
          if (node.has(field) && node.get(field) !== parsed.output.value)
            throw new Error('Conflicting legacy annotation')
          node.set(field, parsed.output.value)
          return false
        })
        if (keep.length !== data.length) node.set('pluginData', keep)
      }
      meta.set('treeFormat', targetFormat)
    })
    return Y.encodeStateAsUpdate(doc, before)
  } finally {
    doc.destroy()
  }
}
