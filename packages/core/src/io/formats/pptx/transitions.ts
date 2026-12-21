import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { SlideTransition } from '@open-pencil/scene-graph/slides'
function timer(timing?: SlideTransition['timing']) {
  if (
    timing?.type !== 'AFTER_DELAY' ||
    !Number.isFinite(timing.delay) ||
    timing.delay < 0 ||
    timing.delay > 3600
  )
    return ''
  return ' advTm="' + Math.round(timing.delay * 1000) + '"'
}
function entrance(incoming?: SlideTransition | null) {
  const direction = new Map([
    ['PUSH_FROM_RIGHT', 'l'],
    ['PUSH_FROM_LEFT', 'r'],
    ['PUSH_FROM_TOP', 'd'],
    ['PUSH_FROM_BOTTOM', 'u']
  ]).get(incoming?.style ?? '')
  if (direction) return '<p:push dir="' + direction + '"/>'
  return incoming?.style === 'DISSOLVE' ? '<p:fade/>' : ''
}
export function restoreTransitions(output: Uint8Array, roots: SceneNode[]) {
  if (!roots.some((n) => n.slide?.transition || n.slide?.skipped)) return output
  const files = unzipSync(output)
  // PowerPoint stores the entrance effect on the destination and the timer on the source.
  for (const [i, root] of roots.entries()) {
    const path = 'ppt/slides/slide' + (i + 1) + '.xml'
    let xml = strFromU8(files[path])
    if (root.slide?.skipped) xml = xml.replace('<p:sld ', '<p:sld show="0" ')
    const incoming = roots[i - 1]?.slide?.transition
    const delay = timer(root.slide?.transition?.timing)
    const effect = entrance(incoming)
    if (delay || effect) {
      const duration = Math.max(0, Math.min(60000, Math.round((incoming?.duration ?? 0) * 1000)))
      let speed = 'slow'
      if (duration < 900) speed = 'med'
      if (duration < 400) speed = 'fast'
      const transition =
        '<p:transition xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" spd="' +
        speed +
        '" p14:dur="' +
        (duration || 0) +
        '"' +
        delay +
        '>' +
        effect +
        '</p:transition>'
      const end = xml.includes('</p:clrMapOvr>') ? '</p:clrMapOvr>' : '</p:cSld>'
      xml = xml.replace(end, end + transition)
    }
    files[path] = strToU8(xml)
  }
  return zipSync(files, { level: 0 })
}
