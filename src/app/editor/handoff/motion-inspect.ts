import type { SceneNode } from '@open-pencil/scene-graph'

import { timeline, spline } from './timeline'

export function motionDetails(node: SceneNode) {
  const keys = timeline(node)
  if (!keys) return undefined
  const duration = keys[keys.length - 1].ms
  const style = (k: (typeof keys)[number]) =>
    'transform:translate(' + k.x + '%, ' + k.y + '%); opacity:' + k.opacity + ';'
  const name = 'motion_' + node.id.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 64)
  const css =
    '@keyframes ' +
    name +
    ' {\n' +
    keys
      .map(
        (k) =>
          '  ' +
          (100 * k.ms) / duration +
          '% { ' +
          style(k) +
          (spline(k)
            ? ' animation-timing-function:cubic-bezier(' + spline(k)?.replaceAll(' ', ',') + ');'
            : '') +
          ' }'
      )
      .join('\n') +
    '\n}\n.' +
    name +
    ' { animation:' +
    name +
    ' ' +
    duration +
    'ms linear both; }\n@media (prefers-reduced-motion: reduce) { .' +
    name +
    ' { animation:none; ' +
    style(keys[keys.length - 1]) +
    ' } }'
  return {
    CSS: css,
    JSON: JSON.stringify({ version: 1, unit: '%', keys }, null, 2),
    React:
      'export function Motion({children}) {\n  return <div className="' +
      name +
      '">{children}</div>\n}'
  }
}
