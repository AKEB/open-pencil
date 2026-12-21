import { compact } from 'es-toolkit'

import type { SceneGraph, SceneNode, Fill } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { layoutSizing } from '@open-pencil/scene-graph/layout'
import { formatTextLength, styleRunPieces } from '@open-pencil/scene-graph/text'
import { getNodeVariableModeId } from '@open-pencil/scene-graph/variables'

const px = (n: number) => Number(n.toFixed(2)) + 'px'
const align = {
  MIN: 'flex-start',
  CENTER: 'center',
  MAX: 'flex-end',
  SPACE_BETWEEN: 'space-between',
  STRETCH: 'stretch',
  BASELINE: 'baseline'
}
const solid = (f: Fill) => colorToHex8(f.color, f.opacity * f.color.a)
type SectionId = 'geometry' | 'layout' | 'text' | 'paint' | 'effects' | 'variables' | 'component'
export type PropertyRow = { key: string; value: string; detail?: string; swatch?: string }
export type InspectSection = { id: SectionId; properties: PropertyRow[] }

function typography(n: SceneNode) {
  const spacing = n.letterSpacing
  const css: Record<string, string> = {
    'font-family': JSON.stringify(n.fontFamily),
    'font-size': px(n.fontSize),
    'font-weight': String(n.fontWeight),
    'font-style': n.italic ? 'italic' : 'normal',
    'line-height': n.lineHeight
      ? formatTextLength({ ...n.lineHeight, value: Number(n.lineHeight.value.toFixed(4)) })
      : 'normal',
    'letter-spacing':
      spacing.unit === 'PERCENT'
        ? Number((spacing.value / 100).toFixed(5)) + 'em'
        : px(spacing.value),
    'text-align':
      n.textAlignHorizontal === 'JUSTIFIED' ? 'justify' : n.textAlignHorizontal.toLowerCase()
  }
  const paints = n.fills.filter((f) => f.visible)
  if (paints.length === 1 && paints[0].type === 'SOLID') css.color = solid(paints[0])
  return css
}

function variableRow(graph: SceneGraph, nodeId: string, key: string, id: string): PropertyRow {
  const variable = graph.variables.get(id)
  if (!variable) return { key, value: id, detail: '—' }
  const collection = graph.variableCollections.get(variable.collectionId)
  const mode = getNodeVariableModeId(graph, nodeId, variable.collectionId)
  const modeName = collection?.modes.find((m) => m.modeId === mode)?.name
  const literal = graph.resolveVariableForNode(nodeId, id)
  const swatch = typeof literal === 'object' && 'r' in literal ? colorToHex8(literal) : undefined
  const value =
    swatch ?? (typeof literal === 'object' ? JSON.stringify(literal) : String(literal ?? '—'))
  return {
    key: variable.name,
    value,
    swatch,
    detail: compact([key, collection?.name, modeName, variable.codeSyntax?.WEB]).join(' · ')
  }
}

/** Only declarations shared by every text range belong in the layer CSS. */
export function inspectProperties(graph: SceneGraph, n: SceneNode) {
  const sections: InspectSection[] = []
  const css: Record<string, string> = {}
  function group(id: SectionId, props: PropertyRow[], declarations: Record<string, string> = {}) {
    Object.assign(css, declarations)
    const properties = props.concat(
      Object.entries(declarations).map(([key, value]) => ({
        key,
        value,
        swatch: /^#[a-f0-9]{6,8}$/i.test(value) ? value : undefined
      }))
    )
    if (properties.length) sections.push({ id, properties })
  }
  function geometry() {
    const box: Record<string, string> = { width: px(n.width), height: px(n.height) }
    const parent = graph.getNode(n.parentId ?? '')
    if (parent && parent.layoutMode !== 'NONE' && n.layoutPositioning !== 'ABSOLUTE') {
      for (const axis of ['HORIZONTAL', 'VERTICAL'] as const) {
        const size = axis === 'HORIZONTAL' ? 'width' : 'height'
        const mode = layoutSizing(graph, n, axis)
        if (mode === 'HUG') box[size] = 'fit-content'
        if (mode === 'FILL') {
          if (parent.layoutMode === axis) {
            box.flex = '1 1 0%'
            box['min-' + size] = '0'
            Reflect.deleteProperty(box, size)
          } else box[size] = '100%'
        }
      }
    }
    if (n.rotation) box.transform = 'rotate(' + n.rotation + 'deg)'
    if (n.opacity !== 1) box.opacity = String(n.opacity)
    if (n.independentCorners)
      box['border-radius'] = [
        n.topLeftRadius,
        n.topRightRadius,
        n.bottomRightRadius,
        n.bottomLeftRadius
      ]
        .map(px)
        .join(' ')
    else if (n.cornerRadius) box['border-radius'] = px(n.cornerRadius)
    group(
      'geometry',
      [
        { key: 'X', value: px(n.x) },
        { key: 'Y', value: px(n.y) }
      ],
      box
    )
  }
  function layoutProperties() {
    if (n.layoutMode !== 'NONE') {
      const grid = n.layoutMode === 'GRID'
      const layout: Record<string, string> = {
        display: grid ? 'grid' : 'flex',
        padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(px).join(' ')
      }
      if (grid) {
        for (const [key, tracks] of [
          ['columns', n.gridTemplateColumns],
          ['rows', n.gridTemplateRows]
        ] as const) {
          if (tracks.length)
            layout['grid-template-' + key] = tracks
              .map((t) => {
                if (t.sizing === 'AUTO') return 'auto'
                return t.sizing === 'FR' ? Math.max(0, t.value) + 'fr' : px(t.value)
              })
              .join(' ')
        }
        layout.gap = px(n.gridRowGap) + ' ' + px(n.gridColumnGap)
      }
      if (!grid) {
        if (n.layoutMode === 'VERTICAL') layout['flex-direction'] = 'column'
        layout['justify-content'] = align[n.primaryAxisAlign]
        layout['align-items'] = align[n.counterAxisAlign]
        if (n.layoutWrap === 'WRAP') layout['flex-wrap'] = 'wrap'
      }
      const spacing: PropertyRow[] = []
      if (n.itemSpacing < 0) spacing.push({ key: 'itemSpacing', value: px(n.itemSpacing) })
      else if (!grid && n.primaryAxisAlign !== 'SPACE_BETWEEN') layout.gap = px(n.itemSpacing)
      if (n.layoutWrap === 'WRAP' && n.counterAxisSpacing != null && n.counterAxisSpacing >= 0)
        layout[n.layoutMode === 'VERTICAL' ? 'column-gap' : 'row-gap'] = px(n.counterAxisSpacing)
      group('layout', spacing, layout)
    }
  }
  function textProperties() {
    if (n.type === 'TEXT') {
      const pieces = styleRunPieces(n.styleRuns, n.text.length)
      const ranges = pieces.map(({ start, end, style }) => ({
        start,
        end,
        values: typography({ ...n, ...style })
      }))
      const first = ranges[0]?.values ?? typography(n)
      const shared = Object.fromEntries(
        Object.entries(first).filter(([key, value]) => ranges.every((r) => r.values[key] === value))
      )
      const differences: PropertyRow[] = []
      for (const { start, end, values } of ranges) {
        const diff = Object.entries(values).filter(([k]) => !(k in shared))
        if (diff.length)
          differences.push({
            key: n.text.slice(start, Math.min(end, start + 48)),
            value: diff.map(([k, v]) => k + ': ' + v + ';').join('\n'),
            detail: start + 1 + '–' + end
          })
      }
      group('text', differences, shared)
    }
  }
  function appearance() {
    const paints: PropertyRow[] = []
    const paintCSS: Record<string, string> = {}
    const visible = n.fills.filter((f) => f.visible)
    visible.forEach((f, i) => {
      if (f.type === 'SOLID' && visible.length === 1) {
        if (n.type !== 'TEXT') paintCSS['background-color'] = solid(f)
        return
      }
      if (f.type === 'SOLID')
        paints.push({ key: 'fill ' + (i + 1), value: solid(f), swatch: solid(f) })
      else {
        paints.push({ key: 'fill ' + (i + 1), value: f.type })
        for (const stop of f.gradientStops ?? []) {
          const color = colorToHex8(stop.color, stop.color.a * f.opacity)
          paints.push({
            key: Number((stop.position * 100).toFixed(1)) + '%',
            value: color,
            swatch: color
          })
        }
      }
    })
    for (const s of n.strokes.filter((s) => s.visible)) {
      const color = s.type === 'SOLID' ? solid(s) : undefined
      paints.push({
        key: 'stroke',
        value: color ?? s.type,
        swatch: color,
        detail: px(s.weight) + ' · ' + s.align
      })
    }
    group('paint', paints, paintCSS)
    const effects: PropertyRow[] = []
    const shadows: string[] = []
    for (const e of n.effects.filter((e) => e.visible)) {
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
        shadows.push(
          (e.type === 'INNER_SHADOW' ? 'inset ' : '') +
            [px(e.offset.x), px(e.offset.y), px(e.radius), px(e.spread), colorToHex8(e.color)].join(
              ' '
            )
        )
      } else effects.push({ key: e.type, value: px(e.radius) })
    }
    group('effects', effects, shadows.length ? { 'box-shadow': shadows.join(', ') } : {})
  }
  geometry()
  layoutProperties()
  textProperties()
  appearance()
  const variables = Object.entries(n.boundVariables).map(([key, id]) =>
    variableRow(graph, n.id, key, id)
  )
  if (n.type === 'TEXT') {
    for (const run of n.styleRuns) {
      for (const [key, id] of Object.entries(run.style.boundVariables ?? {})) {
        if (id)
          variables.push(
            variableRow(
              graph,
              n.id,
              key + ' (' + (run.start + 1) + '–' + (run.start + run.length) + ')',
              id
            )
          )
      }
    }
  }
  group('variables', variables)
  if (n.componentId)
    group('component', [
      { key: 'source', value: graph.getNode(n.componentId)?.name ?? n.componentId }
    ])
  return {
    sections,
    rows: sections.flatMap((s) => s.properties.map((r) => [r.key, r.value])),
    css: Object.entries(css)
      .map(([k, v]) => k + ': ' + v + ';')
      .join('\n')
  }
}
