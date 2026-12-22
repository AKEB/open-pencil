import type { SceneGraph } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'

// The IDE accepts one reviewed layer, never the subtree or arbitrary CSS.
export function inspectSnapshot(graph: SceneGraph, id: string) {
  const node = graph.getNode(id)
  if (!node || node.type === 'CANVAS') throw new Error('Choose a layer for Inspect')
  const seen = new Set<string>()
  for (
    let cursor: typeof node | undefined = node;
    cursor;
    cursor = cursor.parentId ? graph.getNode(cursor.parentId) : undefined
  ) {
    if (seen.has(cursor.id) || !cursor.visible) throw new Error('Inspect requires a visible layer')
    seen.add(cursor.id)
  }
  const px = (value: number) => Number(value.toFixed(2)) + 'px'
  const fields = [
    { key: 'width', value: px(node.width) },
    { key: 'height', value: px(node.height) }
  ]
  if (node.opacity < 1)
    fields.push({ key: 'opacity', value: String(Number(node.opacity.toFixed(4))) })
  if (node.cornerRadius > 0 && !node.independentCorners)
    fields.push({ key: 'border-radius', value: px(node.cornerRadius) })
  if (node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL') {
    fields.push(
      { key: 'display', value: 'flex' },
      { key: 'flex-direction', value: node.layoutMode === 'HORIZONTAL' ? 'row' : 'column' }
    )
    if (node.itemSpacing >= 0 && node.primaryAxisAlign !== 'SPACE_BETWEEN')
      fields.push({ key: 'gap', value: px(node.itemSpacing) })
    const padding = [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft]
    if (padding.every((v) => v >= 0))
      fields.push({ key: 'padding', value: padding.map(px).join(' ') })
  }
  const paints = node.fills.filter((f) => f.visible)
  if (paints.length === 1 && paints[0].type === 'SOLID') {
    const fill = paints[0]
    fields.push({
      key: node.type === 'TEXT' ? 'color' : 'background-color',
      value: colorToHex8(fill.color, fill.color.a * fill.opacity)
    })
  }
  const data = JSON.stringify({ version: 1, layer: node.name, fields }, null, 2)
  if (data.length > 65536) throw new Error('Snapshot exceeds the IDE limit')
  return data
}
