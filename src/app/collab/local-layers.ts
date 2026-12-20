import type * as Y from 'yjs'

// A local change to an existing Y.Map comes from this tab. Whole-node
// insertions include initial seed/import, so they aren't evidence of an edit.
export function watchLocalLayers(doc: Y.Doc, receive: (id: string) => void) {
  const nodes = doc.getMap('nodes')
  const change: Parameters<typeof nodes.observeDeep>[0] = (events, transaction) => {
    if (!transaction.local || transaction.origin != null) return
    for (const event of events) {
      const [id] = event.path
      if (
        typeof id === 'string' &&
        (event.path.length > 1 || [...event.keys.keys()].some((k) => !k.startsWith('handoff:')))
      )
        receive(id)
    }
  }
  nodes.observeDeep(change)
  return () => nodes.unobserveDeep(change)
}
