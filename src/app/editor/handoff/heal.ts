import { type createEditor, resolveEditorProfile } from '@open-pencil/core'
import { computeImageHash } from '@open-pencil/scene-graph/images'

import { paintKind } from './retouch'
import { trainSurface } from './surface'
import { matchTexture } from './texture'

export const PHOTO_LIMIT = 4_194_304
function neighbors(i: number, width: number, length: number) {
  const list: number[] = []
  if (i % width > 0) list.push(i - 1)
  if (i % width !== width - 1) list.push(i + 1)
  if (i >= width) list.push(i - width)
  if (i + width < length) list.push(i + width)
  return list
}
// Fill concentric rings from the visible boundary. Weight colours by coverage
// so transparent pixels do not introduce a dark halo. Never mutate the source.
export function healMask(
  source: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  learn = true,
  preserveAlpha = true
) {
  const n = width * height
  if (
    ![width, height].every((x) => Number.isSafeInteger(x) && x > 0) ||
    n > PHOTO_LIMIT ||
    source.length !== 4 * n ||
    mask.length !== n
  )
    throw new Error('Invalid bitmap')
  const output = source.slice()
  const { queue, pending, predict, size } = seed(source, mask, width, learn)
  let count = size
  let start = 0
  while (start < count) {
    const end = count
    for (let k = start; k < end; k++) {
      const i = queue[k]
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        total = 0
      for (const j of neighbors(i, width, n)) {
        if (pending[j] === 1) {
          pending[j] = 2
          queue[count++] = j
        }
        if (pending[j]) continue
        const alpha = output[4 * j + 3]
        r += output[4 * j] * alpha
        g += output[4 * j + 1] * alpha
        b += output[4 * j + 2] * alpha
        a += alpha
        total++
      }
      output.set([r / (a || 1), g / (a || 1), b / (a || 1), a / total], i * 4)
    }
    for (let k = start; k < end; k++) pending[queue[k]] = 0
    start = end
  }
  if (predict)
    for (let i = 0; i < count; i++) if (output[4 * queue[i] + 3]) predict(output, queue[i])
  if (preserveAlpha) restoreTransparency(source, output, queue.subarray(0, count))
  return output
}

type Editor = Pick<ReturnType<typeof createEditor>, 'graph' | 'state' | 'updateNodeWithUndo'>
export function applyHealing(editor: Editor, id: string, original: string, bytes: Uint8Array) {
  const { graph, state } = editor
  const profile = resolveEditorProfile(state)
  const node = graph.getNode(id)
  if (
    !profile.edits ||
    profile.layerEdits !== 'all' ||
    state.selectedIds.size !== 1 ||
    !state.selectedIds.has(id) ||
    !node ||
    node.fills[0]?.imageHash !== original ||
    paintKind(graph, state.currentPageId, id) !== 'photo'
  )
    throw new Error('Photo changed')
  const imageHash = computeImageHash(bytes)
  graph.images.set(imageHash, bytes.slice())
  editor.updateNodeWithUndo(id, { fills: [{ ...node.fills[0], imageHash }] }, 'Repair marked area')
}
function seed(source: Uint8ClampedArray, mask: Uint8Array, width: number, learn: boolean) {
  const n = mask.length
  const pending = mask.map((v) => (v ? 1 : 0))
  const model = learn ? trainSurface(source, width) : undefined
  const queue = new Int32Array(n)
  let count = 0
  for (let i = 0; i < n; i++) {
    if (!pending[i]) continue
    if (neighbors(i, width, n).some((j) => !pending[j])) {
      if (model) for (const j of neighbors(i, width, n)) if (!pending[j]) model.observe(j)
      pending[i] = 2
      queue[count++] = i
    }
  }
  if (!count) throw new Error('Mark part of the photo')
  const predict =
    model && (model.fit() ?? matchTexture(source, mask, width, queue.subarray(0, count)))
  return { queue, pending, predict, size: count }
}

function restoreTransparency(
  source: Uint8ClampedArray,
  output: Uint8ClampedArray,
  repaired: Int32Array
) {
  for (const pixel of repaired) {
    const i = pixel * 4
    output[i + 3] = source[i + 3]
    if (!source[i + 3]) output.set(source.subarray(i, i + 3), i)
  }
}
