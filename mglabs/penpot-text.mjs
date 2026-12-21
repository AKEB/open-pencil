import { pixelLength, textLengthPixels } from '@open-pencil/scene-graph/text'
function check(ok) {
  if (!ok) throw new Error('Invalid Penpot text')
}
function leafStyle(attributes, fill) {
  const fontFamily = attributes.fontFamily ?? 'Inter'
  const fontSize = Number(attributes.fontSize ?? 14),
    fontWeight = Number(attributes.fontWeight ?? 400)
  check(
    typeof fontFamily === 'string' &&
      fontFamily.length <= 256 &&
      fontSize > 0 &&
      fontSize <= 4096 &&
      fontWeight >= 1 &&
      fontWeight <= 1000
  )
  const style = {
    fontFamily,
    fontSize,
    fontWeight,
    italic: attributes.fontStyle === 'italic'
  }
  if (attributes.lineHeight != null) {
    const leading = Number(attributes.lineHeight)
    check(Number.isFinite(leading) && leading > 0 && leading <= 100)
    style.lineHeight = pixelLength(leading * fontSize)
  }
  if (attributes.letterSpacing != null) {
    const spacing = Number(attributes.letterSpacing)
    check(Number.isFinite(spacing) && Math.abs(spacing) <= 4096)
    style.letterSpacing = pixelLength(spacing)
  }
  const fills = attributes.fills?.flatMap(fill)
  if (fills?.length) style.fills = fills
  return style
}
export function penContent(node, warnings, paint) {
  const text = node.text
  check(text.length <= 100000 && node.styleRuns.length <= 4096)
  function span(value, style = {}) {
    const font = { ...node, ...style }
    const spacing = {}
    if (font.lineHeight)
      spacing.lineHeight = String(textLengthPixels(font.lineHeight, font.fontSize) / font.fontSize)
    if (font.letterSpacing?.value)
      spacing.letterSpacing = String(textLengthPixels(font.letterSpacing, font.fontSize))
    return {
      text: value,
      fontFamily: font.fontFamily,
      fontSize: String(font.fontSize),
      ...spacing,
      fontWeight: String(font.fontWeight),
      fontStyle: font.italic ? 'italic' : 'normal',
      fills: font.fills.flatMap(paint)
    }
  }
  const paragraphs = []
  let children = []
  function append(content, style) {
    const parts = content.split('\n')
    for (const [i, value] of parts.entries()) {
      if (i) {
        paragraphs.push({ type: 'paragraph', children: children.length ? children : [span('')] })
        children = []
      }
      if (value) children.push(span(value, style))
    }
  }
  let end = 0
  for (const { start, length, style } of node.styleRuns) {
    check(start >= end && length >= 0 && start + length <= text.length)
    append(text.slice(end, start))
    append(text.slice(start, start + length), style)
    end = start + length
  }
  append(text.slice(end))
  paragraphs.push({ type: 'paragraph', children: children.length ? children : [span('')] })
  warnings.push({
    layer: node.id,
    type: 'TEXT',
    issue: 'Check font availability, alignment and line height in Penpot'
  })
  return { type: 'root', children: [{ type: 'paragraph-set', children: paragraphs }] }
}
export function fromPenText(shape, warnings, fill) {
  const root = shape.content
  check(root?.type === 'root' && Array.isArray(root.children))
  let text = '',
    initial,
    paragraphs = 0,
    runs = 0
  const styleRuns = []
  for (const set of root.children) {
    check(set.type === 'paragraph-set' && Array.isArray(set.children))
    for (const line of set.children) {
      check(line.type === 'paragraph' && Array.isArray(line.children) && paragraphs < 10000)
      if (paragraphs++) text += '\n'
      for (const leaf of line.children) {
        check(
          typeof leaf.text === 'string' &&
            ++runs <= 16000 &&
            text.length + leaf.text.length <= 100000
        )
        const attributes = { ...set, ...line, ...leaf }
        const style = leafStyle(attributes, fill)
        initial ??= style
        if (leaf.text && JSON.stringify(style) !== JSON.stringify(initial))
          styleRuns.push({ start: text.length, length: leaf.text.length, style })
        text += leaf.text
      }
    }
  }
  warnings.push({ id: shape.id, type: 'TEXT', issue: 'Check font metrics, alignment and layout' })
  return { ...initial, text, styleRuns }
}
