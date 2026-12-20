import { compact } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { layoutSizing } from '@open-pencil/scene-graph/layout'

function literal(text: string, swift: boolean) {
  return (
    '"' +
    Array.from(text, (c) => {
      if (c === '"' || c === '\\' || (!swift && c === '$')) return '\\' + c
      const code = c.codePointAt(0) ?? 0
      if (code < 32 || code === 127 || code === 8232 || code === 8233) {
        const hex = code.toString(16)
        return swift ? '\\u{' + hex + '}' : '\\u' + hex.padStart(4, '0')
      }
      return c
    }).join('') +
    '"'
  )
}
const number = (value: number) => (Number.isFinite(value) ? Number(value.toFixed(4)) : 0)

/** A native view for the visible selection. No layer names or plugin metadata. */
export function nativeCode(
  graph: SceneGraph,
  root: SceneNode,
  platform: 'SwiftUI' | 'Compose' | 'Flutter'
) {
  const swift = platform === 'SwiftUI'
  const flags = { usesWrap: false, unsupported: false }
  let remaining = 80
  function emit(n: SceneNode, level: number, parent?: SceneNode): string {
    if (!n.visible || n.internalOnly || n.opacity === 0 || flags.unsupported) return ''
    if (
      --remaining < 0 ||
      level > 12 ||
      !['FRAME', 'GROUP', 'RECTANGLE', 'ELLIPSE', 'TEXT', 'INSTANCE', 'COMPONENT'].includes(n.type)
    ) {
      flags.unsupported = true
      return ''
    }
    const fill = n.fills.filter((f) => f.visible)
    if (fill.length > 1 || fill.some((f) => f.type !== 'SOLID')) {
      flags.unsupported = true
      return ''
    }
    const { nodes, horizontal, wrap, flow } = groupLayout(graph, n)
    if (wrap) flags.usesWrap = true
    const children = compact(nodes.map((c) => emit(c, level + 1, flow ? n : undefined)))
    const layer = nativeLayer(
      graph,
      n,
      level,
      swift ? 2 : 1,
      parent,
      children,
      flow,
      wrap,
      horizontal
    )
    if (swift) return swiftLayer(layer)
    if (platform === 'Flutter') return flutterLayer(layer)
    return composeLayer(layer)
  }
  const body = emit(root, swift ? 2 : 1)
  if (flags.unsupported || !body) return undefined
  if (platform === 'Flutter')
    return `import 'package:flutter/widgets.dart';

class SelectedLayer extends StatelessWidget {
  const SelectedLayer({super.key});

  @override
  Widget build(BuildContext context) {
    return ${body.trim()};
  }
}`
  return swift
    ? `import SwiftUI

${flags.usesWrap ? swiftFlow : ''}struct SelectedLayer: View {
    var body: some View {
${body}
    }
}`
    : `import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.*

${flags.usesWrap ? '@OptIn(ExperimentalLayoutApi::class)\n' : ''}@Composable
fun SelectedLayer() {
${body}
}`
}

// SwiftUI's built-in stacks do not wrap. Measure and place with the same line breaks.
const swiftFlow = `private struct SelectedFlow: Layout {
    let gap: CGFloat
    let lineGap: CGFloat

    private func arrange(_ children: Subviews, width: CGFloat) -> (CGSize, [CGPoint]) {
        var x: CGFloat = 0
        var y: CGFloat = 0
        var line: CGFloat = 0
        var widest: CGFloat = 0
        var positions: [CGPoint] = []
        for child in children {
            let size = child.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                x = 0
                y += line + lineGap
                line = 0
            }
            positions.append(CGPoint(x: x, y: y))
            widest = max(widest, x + size.width)
            x += size.width + gap
            line = max(line, size.height)
        }
        return (CGSize(width: widest, height: y + line), positions)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(subviews, width: proposal.width ?? .infinity).0
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let points = arrange(subviews, width: bounds.width).1
        for (child, point) in zip(subviews, points) {
            child.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y),
                        anchor: .topLeading, proposal: .unspecified)
        }
    }
}

`

function groupLayout(graph: SceneGraph, n: SceneNode) {
  const nodes = graph.getChildren(n.id)
  const horizontal = n.layoutMode === 'HORIZONTAL'
  const wrap =
    horizontal &&
    n.layoutWrap === 'WRAP' &&
    !nodes.some(
      (c) =>
        c.visible &&
        (c.layoutPositioning === 'ABSOLUTE' ||
          layoutSizing(graph, c, 'HORIZONTAL') === 'FILL' ||
          layoutSizing(graph, c, 'VERTICAL') === 'FILL')
    )

  const flow =
    (horizontal || n.layoutMode === 'VERTICAL') &&
    (n.layoutWrap === 'NO_WRAP' || wrap) &&
    !nodes.some((c) => c.visible && c.layoutPositioning === 'ABSOLUTE')
  return { nodes, horizontal, wrap, flow }
}
function nativeLayer(
  graph: SceneGraph,
  n: SceneNode,
  level: number,
  baseLevel: number,
  parent: SceneNode | undefined,
  children: string[],
  flow: boolean,
  wrap: boolean,
  horizontal: boolean
) {
  const fill = n.fills.filter((p) => p.visible)
  const paint = fill.at(0),
    color = paint?.color
  const alpha = paint ? number(paint.color.a * paint.opacity) : 0
  const hex = color ? colorToHex8(color, alpha).slice(1) : '00000000'
  const rgba = color
    ? 'Color(red: ' +
      number(color.r) +
      ', green: ' +
      number(color.g) +
      ', blue: ' +
      number(color.b) +
      ', opacity: ' +
      alpha +
      ')'
    : 'Color.clear'
  const argb = 'Color(0x' + (hex.slice(6) || 'FF') + hex.slice(0, 6) + ')'
  const w = number(n.width),
    h = number(n.height),
    r = number(n.cornerRadius),
    x = number(n.x),
    y = number(n.y)
  const indent = '    '.repeat(level)
  const text = n.type === 'TEXT',
    oval = n.type === 'ELLIPSE'
  const size = number(n.fontSize),
    opacity = number(n.opacity)
  const [top, right, bottom, left, gap] = [
    n.paddingTop,
    n.paddingRight,
    n.paddingBottom,
    n.paddingLeft,
    n.itemSpacing
  ].map(number)
  const sx = parent || flow ? layoutSizing(graph, n, 'HORIZONTAL') : 'FIXED'
  const sy = parent || flow ? layoutSizing(graph, n, 'VERTICAL') : 'FIXED'
  const placed = !parent && level > baseLevel
  const grow =
    parent?.layoutMode === 'HORIZONTAL'
      ? sx === 'FILL'
      : parent?.layoutMode === 'VERTICAL' && sy === 'FILL'

  const lineGap = Math.max(0, number(n.counterAxisSpacing ?? gap))
  return {
    n,
    parent,
    children,
    flow,
    wrap,
    horizontal,
    rgba,
    argb,
    w,
    h,
    r,
    x,
    y,
    indent,
    text,
    oval,
    size,
    opacity,
    top,
    right,
    bottom,
    left,
    gap,
    sx,
    sy,
    placed,
    grow,
    lineGap
  }
}
type NativeLayer = ReturnType<typeof nativeLayer>
function flutterGroup({
  horizontal,
  n,
  indent,
  flow,
  wrap,
  children,
  sx,
  sy,
  gap,
  lineGap
}: NativeLayer) {
  const axis = horizontal ? 'Row' : 'Column'
  let cross = 'start'
  if (n.counterAxisAlign === 'CENTER') cross = 'center'
  if (n.counterAxisAlign === 'MAX') cross = 'end'
  const spacer =
    ',\n' +
    indent +
    '  SizedBox(' +
    (horizontal ? 'width' : 'height') +
    ': ' +
    Math.max(0, gap) +
    '),\n'
  if (!flow) return 'Stack(children: [\n' + children.join(',\n') + '\n' + indent + '])'
  if (wrap)
    return (
      'Wrap(spacing: ' +
      Math.max(0, gap) +
      ', runSpacing: ' +
      lineGap +
      ', children: [' +
      children.join(',\n') +
      '])'
    )
  return (
    axis +
    '(mainAxisSize: MainAxisSize.' +
    ((horizontal ? sx : sy) === 'HUG' ? 'min' : 'max') +
    ', crossAxisAlignment: CrossAxisAlignment.' +
    cross +
    ', children: [\n' +
    children.join(spacer) +
    '\n' +
    indent +
    '])'
  )
}
function flutterSize(axis: string, sizing: string, size: number, grow: boolean) {
  if (sizing === 'FIXED') return axis + ': ' + size + ', '
  if (sizing === 'FILL' && !grow) return axis + ': double.infinity, '
  return ''
}
function flutterLayer(layer: NativeLayer) {
  const {
    text,
    n,
    argb,
    size,
    oval,
    r,
    sx,
    sy,
    w,
    h,
    grow,
    flow,
    left,
    top,
    right,
    bottom,
    opacity,
    placed,
    x,
    y,
    indent,
    children
  } = layer
  let contents: string | undefined
  if (text)
    contents =
      'Text(' +
      literal(n.text, false) +
      ', style: TextStyle(color: ' +
      argb +
      ', fontSize: ' +
      size +
      '))'
  else if (children.length) contents = flutterGroup(layer)
  const width = flutterSize('width', sx, w, grow)
  const height = flutterSize('height', sy, h, grow)
  const shape = oval ? 'shape: BoxShape.circle' : 'borderRadius: BorderRadius.circular(' + r + ')'
  const padding = flow
    ? 'padding: EdgeInsets.fromLTRB(' + left + ', ' + top + ', ' + right + ', ' + bottom + '), '
    : ''
  let widget =
    'Container(' +
    width +
    height +
    padding +
    (text
      ? ''
      : 'decoration: BoxDecoration(color: ' +
        argb +
        ', ' +
        shape +
        '), ' +
        (n.clipsContent ? 'clipBehavior: Clip.antiAlias, ' : '')) +
    (contents ? 'child: ' + contents : '') +
    ')'
  if (opacity !== 1) widget = 'Opacity(opacity: ' + opacity + ', child: ' + widget + ')'
  if (placed) widget = 'Positioned(left: ' + x + ', top: ' + y + ', child: ' + widget + ')'
  if (grow) widget = 'Expanded(child: ' + widget + ')'
  return indent + widget
}
function swiftAlignment(n: SceneNode, horizontal: boolean) {
  if (n.counterAxisAlign === 'CENTER') return '.center'
  if (horizontal) return n.counterAxisAlign === 'MAX' ? '.bottom' : '.top'
  return n.counterAxisAlign === 'MAX' ? '.trailing' : '.leading'
}
function swiftGroup({ n, horizontal, gap, lineGap, flow, wrap }: NativeLayer) {
  if (wrap) return 'SelectedFlow(gap: ' + Math.max(0, gap) + ', lineGap: ' + lineGap + ')'
  if (!flow) return 'ZStack(alignment: .topLeading)'
  return (
    (horizontal ? 'HStack' : 'VStack') +
    '(alignment: ' +
    swiftAlignment(n, horizontal) +
    ', spacing: ' +
    gap +
    ')'
  )
}
function swiftLayer(layer: NativeLayer) {
  const {
    text,
    n,
    rgba,
    size,
    oval,
    r,
    sx,
    sy,
    w,
    h,
    flow,
    left,
    top,
    right,
    bottom,
    opacity,
    placed,
    x,
    y,
    indent,
    children
  } = layer
  const group = swiftGroup(layer)
  const shape = oval ? 'Ellipse()' : 'RoundedRectangle(cornerRadius: ' + r + ')'
  const body = text
    ? 'Text(verbatim: ' +
      literal(n.text, true) +
      ').font(.system(size: ' +
      size +
      ')).foregroundColor(' +
      rgba +
      ')'
    : group +
      ' {\n' +
      (children.length ? children.join('\n') : indent + '    Color.clear') +
      '\n' +
      indent +
      '}'
  const padding = flow
    ? '.padding(EdgeInsets(top: ' +
      top +
      ', leading: ' +
      left +
      ', bottom: ' +
      bottom +
      ', trailing: ' +
      right +
      '))'
    : ''
  const fixed =
    sx === 'FIXED' || sy === 'FIXED'
      ? '.frame(width: ' +
        (sx === 'FIXED' ? w : 'nil') +
        ', height: ' +
        (sy === 'FIXED' ? h : 'nil') +
        ', alignment: .topLeading)'
      : ''
  const fillSize =
    sx === 'FILL' || sy === 'FILL'
      ? '.frame(maxWidth: ' +
        (sx === 'FILL' ? '.infinity' : 'nil') +
        ', maxHeight: ' +
        (sy === 'FILL' ? '.infinity' : 'nil') +
        ', alignment: .topLeading)'
      : ''
  return (
    indent +
    body +
    padding +
    fixed +
    fillSize +
    (text ? '' : '.background(' + shape + '.fill(' + rgba + '))') +
    (n.clipsContent ? '.clipShape(' + shape + ')' : '') +
    '.opacity(' +
    opacity +
    ')' +
    (placed ? '.offset(x: ' + x + ', y: ' + y + ')' : '')
  )
}
function composeSize({ sx, sy, w, h, grow, parent }: NativeLayer) {
  if (sx === 'FIXED' && sy === 'FIXED') return '.requiredSize(' + w + '.dp, ' + h + '.dp)'
  let output = grow ? '.weight(1f)' : ''
  if (sx === 'FIXED') output += '.width(' + w + '.dp)'
  else if (sx === 'FILL' && parent?.layoutMode !== 'HORIZONTAL') output += '.fillMaxWidth()'
  if (sy === 'FIXED') output += '.height(' + h + '.dp)'
  else if (sy === 'FILL' && parent?.layoutMode !== 'VERTICAL') output += '.fillMaxHeight()'
  return output
}
function composeLayer(layer: NativeLayer) {
  const {
    text,
    n,
    argb,
    size,
    oval,
    r,
    flow,
    left,
    top,
    right,
    bottom,
    opacity,
    placed,
    x,
    y,
    indent,
    children,
    horizontal,
    wrap,
    gap,
    lineGap
  } = layer
  const sizing = composeSize(layer)
  const shape = oval ? 'CircleShape' : 'RoundedCornerShape(' + r + '.dp)'
  const mod =
    'Modifier' +
    (placed ? '.absoluteOffset((' + x + ').dp, (' + y + ').dp)' : '') +
    sizing +
    '.alpha(' +
    opacity +
    'f)' +
    (n.clipsContent ? '.clip(' + shape + ')' : '')
  if (text)
    return (
      indent +
      'BasicText(text = ' +
      literal(n.text, false) +
      ', modifier = ' +
      mod +
      ', style = TextStyle(color = ' +
      argb +
      ', fontSize = ' +
      size +
      '.sp))'
    )
  let layout = 'Box'
  if (flow) layout = horizontal ? 'Row' : 'Column'
  if (wrap) layout = 'FlowRow'
  const padding = flow
    ? '.padding(start = ' +
      left +
      '.dp, top = ' +
      top +
      '.dp, end = ' +
      right +
      '.dp, bottom = ' +
      bottom +
      '.dp), ' +
      (horizontal ? 'horizontal' : 'vertical') +
      'Arrangement = Arrangement.spacedBy(' +
      gap +
      '.dp)' +
      (wrap ? ', verticalArrangement = Arrangement.spacedBy(' + lineGap + '.dp)' : '')
    : ''
  return (
    indent +
    layout +
    '(' +
    mod +
    '.background(' +
    argb +
    ', ' +
    shape +
    ')' +
    padding +
    ') {\n' +
    children.join('\n') +
    '\n' +
    indent +
    '}'
  )
}
