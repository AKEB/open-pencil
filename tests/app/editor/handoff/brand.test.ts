import { expect, test } from 'bun:test'

import { toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { WHITE } from '@open-pencil/scene-graph/constants'
import { computeImageHash } from '@open-pencil/scene-graph/images'

import { campaignPreview, copySlots, photoSlots } from '@/app/editor/handoff/brand'
import { duplicateCampaign } from '@/app/editor/handoff/campaign-copy'
test('marketing can change campaign copy at two sizes without editing a logo, typography or last month’s artwork', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 960 })
  const logo = g.createNode('TEXT', frame.id, { locked: true, name: '@slot/logo', text: 'Brand' })
  const title = g.createNode('TEXT', frame.id, {
    name: '@slot/title',
    text: 'January',
    fontSize: 24
  })
  expect(copySlots(g, frame.id)).toHaveLength(1)
  for (const width of [768, 1440]) {
    const { scene } = campaignPreview(g, frame.id, width, { [title.id]: 'February' })
    expect(scene.getNode(title.id)).toMatchObject({ text: 'February', fontSize: 24 })
    expect(scene.getNode(frame.id)?.width).toBe(width)
    expect(scene.getNode(logo.id)?.text).toBe('Brand')
  }
  expect(() => campaignPreview(g, frame.id, 768, { [logo.id]: 'Other' })).toThrow()
  expect(title.text).toBe('January')
  expect(frame.width).toBe(960)
})

test('marketing replaces a product photo but cannot overwrite a locked logo or add the new file to the shared asset store', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id)
  const protectedGroup = g.createNode('FRAME', frame.id, { locked: true })
  const make = (parent: string) =>
    g.createNode('RECTANGLE', parent, {
      name: '@photo/product',
      fills: [
        {
          type: 'IMAGE',
          imageHash: 'original',
          imageScaleMode: 'FIT',
          color: WHITE,
          visible: true,
          opacity: 0.8
        }
      ]
    })
  const photo = make(frame.id)
  const logo = make(protectedGroup.id)
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  expect(photoSlots(g, frame.id).map((item) => item.id)).toEqual([photo.id])
  for (const width of [768, 1440]) {
    const { scene } = campaignPreview(g, frame.id, width, {}, new Map([[photo.id, png]]))
    expect(scene.getNode(photo.id)?.fills[0]).toMatchObject({
      imageScaleMode: 'FIT',
      opacity: 0.8,
      imageHash: computeImageHash(png)
    })
    expect(scene.images.get(computeImageHash(png))).toEqual(png)
  }
  expect(g.images.size).toBe(0)
  expect(photo.fills[0].imageHash).toBe('original')
  expect(() => campaignPreview(g, frame.id, 768, {}, new Map([[logo.id, png]]))).toThrow()
  expect(() =>
    campaignPreview(g, frame.id, 768, {}, new Map([[photo.id, new Uint8Array(10)]]))
  ).toThrow()
})

test('an editable product variant embeds the replacement without changing the original image reference', () => {
  const editor = createEditor()
  const g = editor.graph
  const frame = g.createNode('FRAME', editor.state.currentPageId, { width: 960, height: 300 })
  const protectedGroup = g.createNode('FRAME', frame.id, { locked: true })
  const make = (parent: string) =>
    g.createNode('RECTANGLE', parent, {
      name: '@photo/product',
      fills: [
        {
          type: 'IMAGE',
          imageHash: 'original',
          imageScaleMode: 'FIT',
          color: WHITE,
          visible: true,
          opacity: 0.8
        }
      ]
    })
  const photo = make(frame.id)
  const logo = make(protectedGroup.id)
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )

  editor.select([frame.id])
  expect(() => duplicateCampaign(editor, frame.id, {}, new Map([[logo.id, png]]))).toThrow()
  expect(g.images.has(computeImageHash(png))).toBe(false)
  duplicateCampaign(editor, frame.id, {}, new Map([[photo.id, png]]))
  const [id] = editor.state.selectedIds
  const changed = photoSlots(g, id)[0]
  expect(g.getNode(changed.id)?.fills[0]).toMatchObject({
    imageHash: computeImageHash(png),
    imageScaleMode: 'FIT',
    opacity: 0.8
  })
  expect(g.images.get(computeImageHash(png))).toEqual(png)
  expect(photo.fills[0].imageHash).toBe('original')
  editor.undo.undo()
  expect(g.getNode(id)).toBeFalsy()
  editor.undo.redo()
  expect(g.getNode(changed.id)?.fills[0].imageHash).toBe(computeImageHash(png))
})

test('choosing a nested campaign cannot bypass a locked parent or edit the contents of the linked brand logo', () => {
  const g = new SceneGraph()
  const protectedArea = g.createNode('FRAME', g.getPages()[0].id, { locked: true })
  const ad = g.createNode('FRAME', protectedArea.id, { width: 960, height: 300 })
  const label = g.createNode('TEXT', ad.id, { name: '@slot/title', text: 'Product' })
  const logo = g.createNode('INSTANCE', ad.id)
  const tagline = g.createNode('TEXT', logo.id, { name: '@slot/title', text: 'Brand' })
  expect(copySlots(g, ad.id)).toEqual([])
  expect(() => campaignPreview(g, ad.id, 768, { [label.id]: 'New' })).toThrow()
  g.updateNode(protectedArea.id, { locked: false })
  expect(copySlots(g, ad.id).map((slot) => slot.id)).toEqual([label.id])
  expect(() => campaignPreview(g, ad.id, 768, { [tagline.id]: 'Replace' })).toThrow()
  g.updateNode(protectedArea.id, { visible: false })
  expect(copySlots(g, ad.id)).toEqual([])
})
