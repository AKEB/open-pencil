import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { layoutSizing } from '@open-pencil/scene-graph/layout'

function literal(text: string, swift: boolean) {
  return (
    '"' +
    Array.from(text, (c) => {
      if (c === '"' || c === '\\' || (!swift && c === '$')) return '\\' + c
      const code = c.codePointAt(0)!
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
  let remaining = 80,
    unsupported = false
  function emit(n: SceneNode, level: number, parent?: SceneNode): string {
    if (!n.visible || n.internalOnly || n.opacity === 0 || unsupported) return ''
    if (
      --remaining < 0 ||
      level > 12 ||
      !['FRAME', 'GROUP', 'RECTANGLE', 'ELLIPSE', 'TEXT', 'INSTANCE', 'COMPONENT'].includes(n.type)
    ) {
      unsupported = true
      return ''
    }
    const fill = n.fills.filter((f) => f.visible)
    if (fill.length > 1 || fill.some((f) => f.type !== 'SOLID')) {
      unsupported = true
      return ''
    }
    const paint = fill[0],
      color = paint?.color
    const alpha = color ? number(color.a * paint.opacity) : 0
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
    const nodes = graph.getChildren(n.id)
    const horizontal = n.layoutMode === 'HORIZONTAL'
    const wrap =
      platform === 'Flutter' &&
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
    const children = nodes.map((c) => emit(c, level + 1, flow ? n : undefined)).filter(Boolean)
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
    const placed = n !== root && !parent
    const grow =
      parent?.layoutMode === 'HORIZONTAL'
        ? sx === 'FILL'
        : parent?.layoutMode === 'VERTICAL' && sy === 'FILL'
    if (platform === 'Flutter') {
      const axis = horizontal ? 'Row' : 'Column'
      const cross =
        n.counterAxisAlign === 'CENTER' ? 'center' : n.counterAxisAlign === 'MAX' ? 'end' : 'start'
      const spacer =
        ',\n' +
        indent +
        '  SizedBox(' +
        (horizontal ? 'width' : 'height') +
        ': ' +
        Math.max(0, gap) +
        '),\n'
      const group = wrap
        ? 'Wrap(spacing: ' +
          Math.max(0, gap) +
          ', runSpacing: ' +
          Math.max(0, number(n.counterAxisSpacing ?? gap)) +
          ', children: [' +
          children.join(',\n') +
          '])'
        : flow
          ? axis +
            '(mainAxisSize: MainAxisSize.' +
            ((horizontal ? sx : sy) === 'HUG' ? 'min' : 'max') +
            ', crossAxisAlignment: CrossAxisAlignment.' +
            cross +
            ', children: [\n' +
            children.join(spacer) +
            '\n' +
            indent +
            '])'
          : 'Stack(children: [\n' + children.join(',\n') + '\n' + indent + '])'
      const contents = text
        ? 'Text(' +
          literal(n.text, false) +
          ', style: TextStyle(color: ' +
          argb +
          ', fontSize: ' +
          size +
          '))'
        : children.length
          ? group
          : undefined
      const shape = oval
        ? 'shape: BoxShape.circle'
        : 'borderRadius: BorderRadius.circular(' + r + ')'
      const width =
        sx === 'FIXED'
          ? 'width: ' + w + ', '
          : sx === 'FILL' && !grow
            ? 'width: double.infinity, '
            : ''
      const height =
        sy === 'FIXED'
          ? 'height: ' + h + ', '
          : sy === 'FILL' && !grow
            ? 'height: double.infinity, '
            : ''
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
    if (swift) {
      const shape = oval ? 'Ellipse()' : 'RoundedRectangle(cornerRadius: ' + r + ')'
      const alignment =
        n.counterAxisAlign === 'CENTER'
          ? '.center'
          : horizontal
            ? n.counterAxisAlign === 'MAX'
              ? '.bottom'
              : '.top'
            : n.counterAxisAlign === 'MAX'
              ? '.trailing'
              : '.leading'
      const group = wrap
        ? 'Wrap(spacing: ' +
          Math.max(0, gap) +
          ', runSpacing: ' +
          Math.max(0, number(n.counterAxisSpacing ?? gap)) +
          ', children: [' +
          children.join(',\n') +
          '])'
        : flow
          ? (horizontal ? 'HStack' : 'VStack') +
            '(alignment: ' +
            alignment +
            ', spacing: ' +
            gap +
            ')'
          : 'ZStack(alignment: .topLeading)'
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
    const shape = oval ? 'CircleShape' : 'RoundedCornerShape(' + r + '.dp)'
    const sizing =
      sx === 'FIXED' && sy === 'FIXED'
        ? '.requiredSize(' + w + '.dp, ' + h + '.dp)'
        : (grow ? '.weight(1f)' : '') +
          (sx === 'FIXED'
            ? '.width(' + w + '.dp)'
            : sx === 'FILL' && parent?.layoutMode !== 'HORIZONTAL'
              ? '.fillMaxWidth()'
              : '') +
          (sy === 'FIXED'
            ? '.height(' + h + '.dp)'
            : sy === 'FILL' && parent?.layoutMode !== 'VERTICAL'
              ? '.fillMaxHeight()'
              : '')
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
    const layout = flow ? (horizontal ? 'Row' : 'Column') : 'Box'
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
        '.dp)'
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
  const body = emit(root, swift ? 2 : 1)
  if (unsupported || !body) return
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

struct SelectedLayer: View {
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

@Composable
fun SelectedLayer() {
${body}
}`
}
