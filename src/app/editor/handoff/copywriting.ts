import { resolveEditorProfile, type createEditor } from '@open-pencil/core'

import { revise } from './assistant'

export function writingPrompt(instruction: string) {
  const brief = instruction.trim()
  if (!brief || brief.length > 500) throw new Error('Write a short brief')
  return (
    'Write three different short UI labels in the language of the request. Keep prices, dates and counts exact. No markup or links. Respond with a JSON array of exactly three non-empty strings. No commentary. Request: ' +
    brief +
    '\n/no_think'
  )
}
export function alternatives(answer: string) {
  const draft = ['a', 'b', 'c'].map((id) => ({ id, before: '', after: '' }))
  const labels = revise(draft, answer).map((card) => card.after.trim())
  if (new Set(labels).size !== 3 || labels.some((label) => /[<>]/.test(label)))
    throw new Error('Expected three different labels')
  return labels
}
type Editor = Pick<
  ReturnType<typeof createEditor>,
  'undo' | 'createShape' | 'updateNodeWithUndo' | 'graph' | 'state'
>
export function placeText(editor: Editor, page: string, copy: string) {
  const text = copy.trim()
  if (
    !resolveEditorProfile(editor.state).edits ||
    editor.state.currentPageId !== page ||
    /[<>]/.test(text)
  )
    throw new Error('Review again')
  revise([{ id: page, before: '', after: text }], JSON.stringify([text]))
  const x = editor.graph
    .getChildren(page)
    .reduce((edge, node) => Math.max(edge, node.x + node.width + 48), 0)
  let id = ''
  editor.undo.runBatch('Insert copy', () => {
    id = editor.createShape('TEXT', x, 0, 320, 40, page, text.slice(0, 48))
    editor.updateNodeWithUndo(id, {
      text,
      fontSize: 18,
      textAutoResize: 'HEIGHT',
      fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 0.1, g: 0.1, b: 0.1, a: 1 } }]
    })
  })
  return id
}
