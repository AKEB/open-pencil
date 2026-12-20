import { computeLayout } from '@open-pencil/core/layout'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { descendants, sceneFor } from './playback'

export function previewTargets(graph: SceneGraph, id: string) {
  const node = graph.getNode(id)
  if (!node || !['GROUP', 'FRAME', 'COMPONENT', 'INSTANCE'].includes(node.type)) return []
  const master = node.componentId ? graph.getNode(node.componentId) : node
  const set = graph.getNode(master?.parentId ?? '')
  const variants =
    set?.type === 'COMPONENT_SET'
      ? graph.getChildren(set.id).filter((c) => c.type === 'COMPONENT' && c.visible && c.id !== id)
      : []
  return [node, ...variants].map((c) => ({ id: c.id, name: c.name }))
}

type PreviewOptions = { height?: number; rotate?: boolean; textScale?: number }

function scaleLabelSizes(scene: SceneGraph, target: string, scale: number) {
  const root = scene.getNode(target)
  if (!root || scale === 1) return
  for (const node of descendants(scene, root)) {
    if (node.type !== 'TEXT') continue
    scene.updateNode(node.id, {
      fontSize: node.fontSize * scale,
      styleRuns: node.styleRuns.map((run) =>
        run.style.fontSize === undefined
          ? run
          : { ...run, style: { ...run.style, fontSize: run.style.fontSize * scale } }
      )
    })
  }
}

function validDimension(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 4096
}

export function previewLayout(
  graph: SceneGraph,
  id: string,
  target: string,
  width: number,
  { height, rotate = false, textScale = 1 }: PreviewOptions = {}
) {
  if (![1, 1.25, 1.5, 2].includes(textScale) || (rotate && height === undefined))
    throw new Error('Invalid preview scale or orientation')
  if (height !== undefined && !validDimension(height)) throw new Error('Invalid height')

  if (!validDimension(width) || !previewTargets(graph, id).some((n) => n.id === target))
    throw new Error('Invalid preview')
  const page = graph.pageOf(target)
  if (!page) throw new Error('Missing page')
  const scene = sceneFor(graph, page)
  const item = scene.getNode(target)
  if (!item) throw new Error('Missing component')
  if (item.type === 'GROUP') return { scene, page }
  scaleLabelSizes(scene, target, textScale)
  if (height !== undefined) {
    scene.updateNode(target, {
      width: rotate ? height : width,
      height: rotate ? width : height,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
  } else if (item.layoutMode === 'HORIZONTAL') {
    scene.updateNode(target, { width, primaryAxisSizing: 'FIXED' })
  } else {
    scene.updateNode(target, { width, counterAxisSizing: 'FIXED' })
  }
  computeLayout(scene, target)
  return { scene, page }
}

/** Per-inspector choices are transient. A hidden or deleted size must be rebound explicitly. */
export function previewTarget(
  graph: SceneGraph,
  id: string,
  width: number,
  bindings: Partial<Record<number, string>>
) {
  const selected = bindings[width] ?? id
  return previewTargets(graph, id).some((v) => v.id === selected) ? selected : null
}

// Pointer offsets are reported in the image's local space after the browser
// inverts its CSS perspective. Test the cloned layout, including its mask runs.
export function previewHit(scene: SceneGraph, target: string, bounds: Rect, u: number, v: number) {
  if (!(u >= 0 && v >= 0 && u < 1 && v < 1)) return null
  return scene.hitTestDeep(bounds.x + u * bounds.width, bounds.y + v * bounds.height, target)
}
