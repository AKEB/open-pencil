import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { slideRows } from '@open-pencil/scene-graph/slides'

import { field } from './measure'
import { deckTheme, pigment } from './palette'
import { fitTitle } from './title-fit'

type Theme = ReturnType<typeof deckTheme>
type Editor = Pick<
  ReturnType<typeof createEditor>,
  'graph' | 'state' | 'undo' | 'updateNodeWithUndo'
>
export function titleLayout(
  text: string,
  index: number,
  theme: Theme | null,
  box = { width: 1120, height: 460 }
) {
  const center = theme?.layout === 'center' || (theme?.layout === 'cover' && index === 0)
  const size = theme?.size ?? 60
  const lines = text.split('\n')
  if (lines.length > 16) throw new Error('Too many lines')
  const weight = Math.max(1, text.length / 75, lines.length / 3)
  const fontSize = Math.max(
    16,
    Math.min(Math.round(size / Math.sqrt(weight)), Math.floor(450 / lines.length / 1.25))
  )
  return {
    ...fitTitle(text, theme?.font ?? 'Inter', fontSize, box),
    textAlignHorizontal: center ? ('CENTER' as const) : ('LEFT' as const)
  }
}
export function masterTag(value: string) {
  return { pluginId: 'mglabs-handoff', key: 'slide-master', value }
}
export function updateMasters(editor: Editor, input: string) {
  const theme = deckTheme(input)
  const { graph, state } = editor
  if (!resolveEditorProfile(state).edits) throw new Error('Read only')
  const fills = (color: string) => [
    { type: 'SOLID' as const, color: pigment(color), visible: true, opacity: 1 }
  ]
  const changes: { id: string; patch: Partial<SceneNode> }[] = []
  let count = 0
  for (const [index, slide] of slideRows(graph, state.currentPageId).flat().entries()) {
    if (slide.locked || !slide.visible || !field(slide, 'slide-master')) continue
    const children = graph.getChildren(slide.id)
    const title = children.find((n) => n.type === 'TEXT' && field(n, 'slide-master') === 'title')
    const number = children.find((n) => n.type === 'TEXT' && field(n, 'slide-master') === 'number')
    const accent = children.find(
      (n) => n.type === 'RECTANGLE' && field(n, 'slide-master') === 'accent'
    )
    if (
      !title ||
      !number ||
      !accent ||
      [title, number, accent].some((n) => n.locked || !n.visible || n.styleRuns.length)
    )
      continue
    const pluginData = slide.pluginData.map((p) =>
      p.pluginId === 'mglabs-handoff' && p.key === 'slide-master'
        ? masterTag(JSON.stringify(theme))
        : p
    )
    changes.push(
      { id: slide.id, patch: { pluginData, fills: fills(theme.background) } },
      {
        id: title.id,
        patch: {
          ...titleLayout(title.text, index, theme, title),
          fontFamily: theme.font,
          fills: fills(theme.foreground),
          derivedTextGlyphs: null
        }
      },
      {
        id: number.id,
        patch: { fontFamily: theme.font, fills: fills(theme.accent), derivedTextGlyphs: null }
      },
      { id: accent.id, patch: { fills: fills(theme.accent) } }
    )
    count++
  }
  editor.undo.runBatch('Update slide masters', () => {
    for (const { id, patch } of changes) editor.updateNodeWithUndo(id, patch)
  })
  return count
}
