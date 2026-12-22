import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { nativeCode } from '@/app/editor/handoff/native'
import { scrollScene, sceneFor } from '@/app/editor/handoff/playback'

test('order code for every mobile team carries the public amount and omits hidden internal rates and metadata', () => {
  const { graph: g } = createEditor()
  const offer = g.createNode('FRAME', g.getPages()[0].id, {
    name: 'secret campaign',
    width: 300,
    height: 130
  })
  g.createNode('TEXT', offer.id, { text: 'Buy "Mini" $42', width: 220, height: 40 })
  const hidden = g.createNode('FRAME', offer.id, { visible: false })
  g.createNode('TEXT', hidden.id, { text: 'Internal cost 9' })
  for (const target of ['SwiftUI', 'Compose', 'Flutter'] as const) {
    const snippet = nativeCode(g, offer, target)
    expect(snippet).toContain('Mini')
    expect(snippet).toContain('42')
    expect(snippet).not.toContain('Internal cost')
    expect(snippet).not.toContain('secret campaign')
  }
})
test('catalogue label scrolls to the top then stays pinned until scrolling back, with no drift or edits to the source', () => {
  const { graph: g } = createEditor()
  const page = g.getPages()[0].id
  const offer = g.createNode('FRAME', page, {
    width: 300,
    height: 320,
    prototypeScroll: 'VERTICAL'
  })
  const list = g.createNode('FRAME', offer.id, {
    width: 280,
    height: 240,
    y: 20,
    prototypeScroll: 'VERTICAL'
  })
  const label = g.createNode('TEXT', list.id, {
    text: 'Offers',
    y: 90,
    pluginData: [{ pluginId: 'mglabs-handoff', key: 'sticky', value: '1' }]
  })
  g.createNode('RECTANGLE', list.id, { height: 700, y: 110 })
  const copy = sceneFor(g, page)
  const target = copy.getNode(list.id)
  if (!target) throw new Error('Missing catalogue')
  const origins = new Map<string, number>()
  let offset = 0
  for (const [delta, want] of [
    [40, 50],
    [80, 0],
    [200, 0],
    [900, 0],
    [-500, 20],
    [-100, 90]
  ]) {
    offset = scrollScene(copy, target, delta, offset, 'y', origins)
    if (delta === 900) expect(offset).toBe(570)
    expect(copy.getNode(label.id)?.y).toBe(want)
    expect(copy.getNode(list.id)?.y).toBe(20)
    expect(g.getNode(label.id)?.y).toBe(90)
  }
})

import { unsupportedMedia } from '@/app/editor/handoff/offline'
test('179 | warn once for an unsupported video format before downloading a three-screen flow', () => {
  const slide = (mime: string) => ({
    image: '',
    links: [],
    media: { data: 'data:' + mime + ';base64,YQ==', cue: 0 }
  })
  const deck = [slide('video/webm'), slide('video/mp4'), slide('video/webm')]
  expect(unsupportedMedia(deck, (mime) => mime === 'video/mp4')).toEqual(['video/webm'])
  expect(unsupportedMedia(deck, () => true)).toEqual([])
})
