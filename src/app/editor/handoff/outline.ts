import { createDocumentGraph } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { createSlide, slideRows } from '@open-pencil/scene-graph/slides'
import { easingPreset } from '@open-pencil/scene-graph/variables'

import { revise, type Draft } from './assistant'
import { deckTheme, pigment } from './palette'
import { masterTag, titleLayout } from './slide-master'

// Export an isolated scene. Do not clone layers, author names, presenter notes or hyperlinks.
type Options = {
  theme?: string
  accent?: string
  notes?: string[]
  fade?: boolean
  entrance?: 'SLIDE_FROM_BOTTOM' | 'SLIDE_FROM_RIGHT' | 'DISSOLVE' | ''
  seconds?: number
}
export function groupHeadlines(draft: Draft[]) {
  const groups = new Map<string, Draft[]>()
  for (const item of draft) {
    const tag =
      item.after
        .trim()
        .match(/^#([^\s#]+)/u)?.[1]
        .toLowerCase() ?? ''
    const group = groups.get(tag) ?? []
    group.push(item)
    groups.set(tag, group)
  }
  return Array.from(groups.values()).flat()
}
function newSlide(graph: SceneGraph, page: string, index: number) {
  const first = slideRows(graph, page)[0][0]
  if (!first.parentId) throw new Error('Missing slide row')
  return index ? createSlide(graph, first.parentId) : first
}
function prepare(draft: Draft[], options: Options, native = true) {
  if (!draft.length || draft.length > 20) throw new Error('Select 1–20 cards')
  const safe = revise(draft, JSON.stringify(draft.map((d) => d.after)))
  const theme = options.theme?.trim() ? deckTheme(options.theme) : null
  const accent = pigment(theme?.accent ?? options.accent ?? '#2933a6')
  const typeface = theme ? { fontFamily: theme.font } : {}
  const graph = native ? createDocumentGraph('slides', 'light') : new SceneGraph()
  const page = graph.getPages()[0].id
  const slides = safe.map(({ after }, index) => {
    const frame = native ? newSlide(graph, page, index) : graph.createNode('FRAME', page)
    const notes = options.notes?.[index] ?? ''
    if (notes.length > 2000) throw new Error('Notes too long')
    graph.updateNode(frame.id, {
      name: 'Slide ' + (index + 1),
      pluginData: [masterTag(JSON.stringify(theme ?? {}))],
      x: index * 1320,
      width: 1280,
      height: 720,
      slide: native
        ? {
            skipped: false,
            notes,
            transition:
              options.fade || options.entrance
                ? {
                    style: options.entrance || 'DISSOLVE',
                    duration: Math.min(3, Math.max(0.1, options.seconds || 0.35)),
                    easing: easingPreset('LINEAR'),
                    timing: { type: 'ON_CLICK' }
                  }
                : null
          }
        : null,
      fills: [
        {
          type: 'SOLID',
          color: theme ? pigment(theme.background) : { r: 0.98, g: 0.98, b: 1, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    graph.createNode('RECTANGLE', frame.id, {
      pluginData: [masterTag('accent')],
      x: 80,
      y: 80,
      width: 80,
      height: 8,
      fills: [{ type: 'SOLID', color: accent, visible: true, opacity: 1 }]
    })
    graph.createNode('TEXT', frame.id, {
      name: 'Headline',
      x: 80,
      y: 150,
      width: 1120,
      height: 460,
      text: after,
      ...typeface,
      pluginData: [masterTag('title')],
      ...titleLayout(after, index, theme),
      fills: [
        {
          type: 'SOLID',
          color: theme ? pigment(theme.foreground) : { r: 0.08, g: 0.08, b: 0.17, a: 1 },
          visible: true,
          opacity: 1
        }
      ]
    })
    graph.createNode('TEXT', frame.id, {
      name: 'Number',
      pluginData: [masterTag('number')],
      x: 80,
      y: 640,
      width: 1100,
      height: 36,
      text: index + 1 + ' / ' + safe.length,
      ...typeface,
      fontSize: 22,
      fills: [{ type: 'SOLID', color: accent, visible: true, opacity: 1 }]
    })
    return frame.id
  })
  return { graph, page, slides }
}
export async function editableDeck(draft: Draft[], options: Options = {}) {
  const { graph } = prepare(draft, options)
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  return exportFigFile(graph)
}
export async function deck(draft: Draft[], options: Options = {}) {
  const { graph, page, slides } = prepare(
    draft,
    { accent: options.accent, theme: options.theme },
    false
  )
  const { renderNodesToPPTX } = await import('@open-pencil/core/io')
  const data = await renderNodesToPPTX(graph, page, slides)
  if (!data) throw new Error('Empty presentation')
  return data
}
