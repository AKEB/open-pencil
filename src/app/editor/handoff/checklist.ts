import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'

import type { inspectWidget } from './inspector-widget'
import { pigment } from './palette'

type Editor = Pick<
  ReturnType<typeof createEditor>,
  'graph' | 'state' | 'createShape' | 'updateNodeWithUndo' | 'updateNodeWithUndo' | 'undo'
>
function requireEdits(editor: Editor) {
  const profile = resolveEditorProfile(editor.state)
  if (!profile.edits || profile.layerEdits !== 'all') throw new Error('Not editable')
}
function solid(hex: string) {
  return [{ type: 'SOLID' as const, color: pigment(hex), visible: true, opacity: 1 }]
}
const prefix = '✓ Review · '
// Each decision is ordinary text. The shared document never needs to run the inspector.
export function pinReview(editor: Editor, report: ReturnType<typeof inspectWidget>) {
  requireEdits(editor)
  const { graph, state } = editor
  const page = state.currentPageId
  const left = graph
    .getChildren(page)
    .reduce((end, item) => Math.max(end, item.x + item.width + 48), 0)
  const rows = report.fields.map(({ key, value }) => '☐ ' + key + ' · ' + (value ?? '—'))
  let frame = ''
  editor.undo.runBatch('Pin property review', () => {
    frame = editor.createShape(
      'FRAME',
      left,
      0,
      420,
      72 + rows.length * 36,
      page,
      prefix + report.layer
    )
    editor.updateNodeWithUndo(frame, {
      fills: solid('#F3F7FC'),
      cornerRadius: 14,
      clipsContent: true
    })
    for (const [i, text] of [report.layer, ...rows].entries()) {
      const id = editor.createShape(
        'TEXT',
        20,
        i === 0 ? 16 : 18 + i * 36,
        380,
        30,
        frame,
        i === 0 ? 'Title' : 'Review item'
      )
      editor.updateNodeWithUndo(id, {
        text,
        fontSize: i === 0 ? 18 : 14,
        fontWeight: i === 0 ? 600 : 400,
        fills: solid(i === 0 ? '#2243AE' : '#172944')
      })
    }
  })
  return frame
}
export function reviewRows(graph: SceneGraph, id: string) {
  const frame = graph.getNode(id)
  if (frame?.type !== 'FRAME' || !frame.name.startsWith(prefix)) return []
  return graph.getChildren(id).filter((n) => n.type === 'TEXT' && /^[☐☑] /.test(n.text))
}
export function setReviewed(editor: Editor, card: string, id: string, done: boolean) {
  requireEdits(editor)
  const row = reviewRows(editor.graph, card).find((n) => n.id === id)
  if (!row || row.locked || editor.graph.getNode(card)?.locked) throw new Error('Not a review item')
  editor.updateNodeWithUndo(id, { text: (done ? '☑' : '☐') + row.text.slice(1) }, 'Review property')
}
