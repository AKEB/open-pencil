import { compact } from 'es-toolkit'

import type { createEditor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { field } from './measure'
import { lines, specifications } from './specification'

type Editor = Pick<
  ReturnType<typeof createEditor>,
  'state' | 'graph' | 'updateNodeWithUndo' | 'createShape' | 'undo'
>
function active(graph: SceneGraph, id: string) {
  const root = graph.getNode(graph.rootId)
  return root ? specifications(root).find((s) => s.layer === id) : undefined
}
export function cardSource(graph: SceneGraph, id: string) {
  const card = graph.getNode(id)
  if (!card) return undefined
  const layer = field(card, 'requirementSource')
  if (!layer) return undefined
  const accepted = active(graph, layer)
  return {
    layer,
    outdated: !accepted || accepted.version !== field(card, 'requirementVersion'),
    deleted: !graph.getNode(layer)
  }
}
function body(line: string) {
  if (/^\[[xX]\] /.test(line)) return '☑ ' + line.slice(4)
  if (line.startsWith('[ ] ')) return '☐ ' + line.slice(4)
  return '• ' + line
}
export function addCard(editor: Editor, id: string) {
  const { graph } = editor
  const spec = active(graph, id),
    page = editor.state.currentPageId
  if (!spec || graph.pageOf(id) !== page) throw new Error('No current requirement')
  const rows = lines(spec.text)
  if (rows.length > 100) throw new Error('At most 100 lines')
  const title = compact([spec.issue, spec.name.slice(0, 100)]).join(' · ')
  const parts = [{ kind: 'title', body: title }, ...rows].map((row) => {
    const heading = row.kind === 'heading' || row.kind === 'title'
    const text = row.kind === 'bullet' ? body(row.body) : row.body
    const size = heading ? 20 : 16
    return {
      heading,
      text,
      size,
      height:
        Math.max(1, Math.ceil(Array.from(text).length / (heading ? 22 : 28))) *
        Math.ceil(size * 1.6)
    }
  })
  const height = parts.reduce((h, r) => h + r.height + 8, 40)
  const x = graph.getChildren(page).reduce((v, n) => Math.max(n.x + n.width + 40, v), 0)
  let frame = ''
  editor.undo.runBatch('Insert accepted requirements', () => {
    frame = editor.createShape('FRAME', x, 0, 500, height, page, title)
    editor.updateNodeWithUndo(frame, {
      cornerRadius: 12,
      pluginData: [
        { pluginId: 'mglabs-handoff', key: 'requirementSource', value: id },
        { pluginId: 'mglabs-handoff', key: 'requirementVersion', value: spec.version }
      ],
      fills: [{ type: 'SOLID', color: { r: 0.94, g: 0.96, b: 1, a: 1 }, opacity: 1, visible: true }]
    })
    let top = 20
    for (const part of parts) {
      const text = editor.createShape(
        'TEXT',
        24,
        top,
        452,
        part.height,
        frame,
        part.heading ? 'Heading' : 'Requirement'
      )
      editor.updateNodeWithUndo(text, {
        text: part.text,
        fontSize: part.size,
        fontWeight: part.heading ? 700 : 400,
        fills: [
          { type: 'SOLID', color: { r: 0.08, g: 0.14, b: 0.28, a: 1 }, opacity: 1, visible: true }
        ]
      })
      top += part.height + 8
    }
  })
  return frame
}
