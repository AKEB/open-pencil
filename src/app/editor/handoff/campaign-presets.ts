import * as v from 'valibot'

import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { computeImageHash, imageHeader } from '@open-pencil/scene-graph/images'

import { copySlots, photoSlots } from './brand'
import { pigment } from './palette'

const label = (length: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(length), v.regex(/^[^\p{Cc}]+$/u))
const kitSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    style: v.picklist(['night', 'paper', 'leaf']),
    brand: label(19),
    title: label(28),
    action: label(19)
  })
)
export const campaignKits = [
  { version: 1, style: 'night', brand: 'STUDIO 24', title: 'After hours', action: 'Get tickets' },
  { version: 1, style: 'paper', brand: 'THE PRESS', title: 'New edition', action: 'Read more' },
  { version: 1, style: 'leaf', brand: 'FIELD NOTES', title: 'Spring courses', action: 'Join us' }
]
const colors = {
  night: ['#17152e', '#f6f4ff', '#bcafff'],
  paper: ['#ffeedb', '#360f22', '#ff9475'],
  leaf: ['#0c382d', '#ffffff', '#d6f576']
}
export function readKit(text: string) {
  return v.parse(kitSchema, text)
}
function fill(hex: string) {
  return [{ type: 'SOLID' as const, color: pigment(hex), visible: true, opacity: 1 }]
}
type Editor = Pick<
  ReturnType<typeof createEditor>,
  'graph' | 'state' | 'createShape' | 'updateNode' | 'undo'
>
export function insertKit(editor: Editor, payload: string, photo?: Uint8Array) {
  const kit = readKit(payload)
  const { graph, state } = editor
  const profile = resolveEditorProfile(state)
  if (!profile.edits || profile.layerEdits !== 'all') throw new Error('Not editable')
  const page = state.currentPageId
  const [bg, fg, accent] = colors[kit.style]
  let hash = ''
  if (photo) {
    const info = imageHeader(photo)
    if (
      !info ||
      !['image/png', 'image/jpeg'].includes(info.type) ||
      info.width * info.height > 16000000 ||
      photo.byteLength > 4194304
    )
      throw new Error('Invalid photo')
    hash = computeImageHash(photo)
    graph.images.set(hash, photo.slice())
  }
  let left = graph.getChildren(page).reduce((right, n) => Math.max(right, n.x + n.width + 48), 0)
  const ids: string[] = []
  editor.undo.runBatch('Create campaign formats', () => {
    for (const w of [768, 1440]) {
      const h = w === 768 ? 432 : 640
      const id = editor.createShape('FRAME', left, 0, w, h, page, kit.title + ' · ' + w)
      editor.updateNode(id, { fills: fill(bg), clipsContent: true })
      left += w + 48
      ids.push(id)
      const margin = w / 16
      const split = w * 0.56
      const artWidth = w - margin - split
      const artHeight = h - 2 * margin
      function rect(
        name: string,
        x: number,
        y: number,
        width: number,
        height: number,
        color: string,
        radius: number
      ) {
        const shape = editor.createShape('RECTANGLE', x, y, width, height, id, name)
        editor.updateNode(shape, { fills: fill(color), cornerRadius: radius, locked: true })
        return shape
      }
      function label(
        name: string,
        text: string,
        y: number,
        size: number,
        color: string,
        locked = false
      ) {
        const node = editor.createShape('TEXT', margin, y, split - 2 * margin, size * 1.6, id, name)
        editor.updateNode(node, {
          text,
          fontSize: size,
          fontWeight: 700,
          fills: fill(color),
          locked
        })
      }
      const round = kit.style === 'paper' ? 0 : 32
      const art = rect('Artwork', split, margin, artWidth, artHeight, accent, round)
      if (hash)
        editor.updateNode(art, {
          name: '@photo/product',
          locked: false,
          fills: [
            {
              type: 'IMAGE',
              color: pigment(fg),
              imageHash: hash,
              imageScaleMode: 'FILL',
              visible: true,
              opacity: 1
            }
          ]
        })
      else {
        const radius = kit.style === 'leaf' ? artWidth / 2 : round
        for (let i = 0; i < 3; i++) {
          const inset = (i + 1) * artWidth * 0.105
          rect(
            'Motif',
            split + inset,
            margin + inset,
            artWidth - 2 * inset,
            artHeight - 2 * inset,
            i % 2 === 0 ? bg : accent,
            radius
          )
        }
      }
      label('Wordmark', kit.brand, margin, Math.round(w / 52), fg, true)
      const textWidth = split - 2 * margin
      const font = Math.min(w / 17, textWidth / Math.max(1, Array.from(kit.title).length))
      label('@slot/title', kit.title, h * 0.4, font, fg)
      rect('Accent', margin, h * 0.66, textWidth * 0.2, 5, accent, 3)
      label('@slot/action', kit.action, h - margin - w / 29, w / 52, fg)
    }
  })
  return ids
}

export function checkSafeArea(scene: SceneGraph, id: string, inset: number) {
  const root = scene.getNode(id)
  if (!root || !Number.isFinite(inset) || inset < 0 || inset > 200)
    throw new Error('Invalid margin')
  const bounds = getAxisAlignedWorldBounds(root, scene)
  for (const item of [...copySlots(scene, id), ...photoSlots(scene, id)]) {
    const node = scene.getNode(item.id)
    if (!node || (node.type === 'TEXT' && !node.text.trim())) throw new Error('Missing content')
    const b = getAxisAlignedWorldBounds(node, scene)
    if (
      b.width <= 0 ||
      b.height <= 0 ||
      b.x < bounds.x + inset ||
      b.y < bounds.y + inset ||
      b.x + b.width > bounds.x + bounds.width - inset ||
      b.y + b.height > bounds.y + bounds.height - inset
    )
      throw new Error('Outside safe area')
  }
}
