import { highlightBoardCode } from './board-code'
import type { NodeActions } from './nodes/actions'
import type { EditorContext } from './types'
import { pushCreatedSubtreesUndo } from './undo'

type BoardItem = { kind: 'stamp'; text: string } | { kind: 'code'; language: string; text: string }

function itemSize(item: BoardItem) {
  const code = item.kind === 'code'
  const width = code
    ? Math.min(
        960,
        item.text.split('\n').reduce((max, line) => Math.max(max, line.length * 11 + 20), 320)
      )
    : 58
  const height = code
    ? item.text
        .split('\n')
        .reduce((h, line) => h + 26 * Math.max(1, Math.ceil((line.length * 11) / width)), 12)
    : 58
  return { width, height }
}
export function createBoardItemActions(ctx: EditorContext, nodes: NodeActions) {
  function setBoardPalette(colors: string[]) {
    const page = ctx.graph.getNode(ctx.graph.rootId)
    if (
      ctx.state.documentKind !== 'board' ||
      !page ||
      colors.length > 12 ||
      colors.some((value) => !/^#[\da-f]{6}$/i.test(value))
    )
      return false
    const normalized = colors.map((color) => color.toLowerCase())
    if (new Set(normalized).size !== colors.length) return false
    const pluginData = page.pluginData.filter(
      (p) => p.pluginId !== 'mglabs-board' || p.key !== 'palette'
    )
    if (colors.length)
      pluginData.push({ pluginId: 'mglabs-board', key: 'palette', value: normalized.join(',') })
    nodes.updateNodeWithUndo(page.id, { pluginData }, 'Change board palette')
    return true
  }
  function valid(item: BoardItem) {
    return item.kind === 'code'
      ? item.text.length <= 8192 && /^[\w+#.-]{1,24}$/.test(item.language)
      : ['✓', '★', '?', '♥', '+1', '!'].includes(item.text)
  }
  function highlight(item: BoardItem) {
    return item.kind === 'code' ? highlightBoardCode(item.text, item.language) : []
  }
  function addBoardItem(anchorId: string, item: BoardItem) {
    const target = ctx.graph.getNode(anchorId)
    if (
      ctx.state.documentKind !== 'board' ||
      !target ||
      target.locked ||
      !target.visible ||
      !item.text.trim()
    )
      return null
    const code = item.kind === 'code'
    if (!valid(item)) return null
    const bounds = ctx.graph.getAbsoluteBounds(anchorId)
    const pageId = ctx.state.currentPageId
    const previous = new Set(ctx.state.selectedIds)
    const siblings = ctx.graph.getChildren(pageId)
    const x = bounds.x + bounds.width + (code ? 28 : -24)
    let y = bounds.y - (code ? 0 : 24)
    const { width, height } = itemSize(item)
    for (const neighbor of siblings
      .filter((n) => n.x === x && n.id !== anchorId)
      .sort((a, b) => a.y - b.y)) {
      if (y + height > neighbor.y && y < neighbor.y + neighbor.height)
        y = neighbor.y + neighbor.height + 8
    }
    const node = ctx.graph.createNode('TEXT', pageId, {
      name: code ? 'Code · ' + item.language : 'Stamp ' + item.text,
      x,
      y,
      width,
      height,
      text: item.text,
      styleRuns: highlight(item),
      fontFamily: code ? 'Roboto Mono' : 'Inter',
      fontSize: code ? 16 : 36,
      textAutoResize: code ? 'HEIGHT' : 'NONE',
      textAlignHorizontal: code ? 'LEFT' : 'CENTER',
      fills: [
        {
          type: 'SOLID',
          visible: true,
          opacity: 1,
          color: code ? { r: 0.07, g: 0.13, b: 0.26, a: 1 } : { r: 0.64, g: 0.1, b: 0.31, a: 1 }
        }
      ],
      pluginData: [
        { pluginId: 'mglabs-board', key: item.kind, value: code ? item.language : item.text }
      ]
    })
    ctx.runLayoutForNode(node.id)
    pushCreatedSubtreesUndo(ctx, code ? 'Add code sample' : 'Stamp board', [node.id], previous)
    ctx.setSelectedIds(new Set([node.id]))
    ctx.requestRender()
    return node
  }
  function reviseBoardCode(
    id: string,
    before: { text: string; language: string },
    text: string,
    language: string
  ) {
    const node = ctx.graph.getNode(id)
    const item = { kind: 'code' as const, text, language }
    if (
      ctx.state.documentKind !== 'board' ||
      node?.type !== 'TEXT' ||
      node.locked ||
      !node.visible ||
      node.text !== before.text ||
      !valid(item) ||
      !text.trim()
    )
      return false
    const meta = node.pluginData.find((p) => p.pluginId === 'mglabs-board' && p.key === 'code')
    if (!meta || meta.value !== before.language) return false
    const pluginData = node.pluginData.map((p) => (p === meta ? { ...p, value: language } : p))
    nodes.updateNodeWithUndo(
      id,
      {
        pluginData,
        text,
        styleRuns: highlightBoardCode(text, language),
        name: node.name === 'Code · ' + before.language ? 'Code · ' + language : node.name
      },
      'Revise code sample'
    )
    ctx.runLayoutForNode(id)
    ctx.requestRender()
    return true
  }
  return { setBoardPalette, addBoardItem, reviseBoardCode }
}
