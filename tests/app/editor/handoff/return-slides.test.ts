import { expect, test } from 'bun:test'

import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'

import { renderNodesToPPTX } from '@open-pencil/core/io'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { slideRows } from '@open-pencil/scene-graph/slides'
import { easingPreset } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

import { editableDeck } from '@/app/editor/handoff/outline'
import { returnSlides } from '@/app/editor/handoff/return-slides'

async function speakerCopy(includeSpeakerNotes = true) {
  await initCodec()
  const cards = ['Launch', 'Orders'].map((after, i) => ({ after, before: after, id: String(i) }))
  const graph = await parseFigFile(
    (await editableDeck(cards, { notes: ['Memo', 'Later'] })).slice().buffer
  )
  const page = graph.getPages()[0].id
  const data = expectDefined(
    await renderNodesToPPTX(
      graph,
      page,
      slideRows(graph, page)
        .flat()
        .map((n) => n.id),
      { includeSpeakerNotes }
    )
  )
  return unzipSync(data)
}
test('a timed push to the next slide survives the PowerPoint round trip without moving the speaker notes', async () => {
  const parts = await speakerCopy()
  const { graph } = returnSlides(zipSync(parts))
  const page = graph.getPages()[0].id
  const [first, second] = slideRows(graph, page).flat()
  graph.updateNode(first.id, {
    slide: {
      ...expectDefined(first.slide),
      transition: {
        style: 'PUSH_FROM_LEFT',
        easing: easingPreset('LINEAR'),
        duration: 0.45,
        timing: { type: 'AFTER_DELAY', delay: 2.5 }
      }
    }
  })
  const bytes = expectDefined(
    await renderNodesToPPTX(graph, page, [first.id, second.id], { includeSpeakerNotes: true })
  )
  const files = unzipSync(bytes)
  expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('advTm="2500"')
  expect(strFromU8(files['ppt/slides/slide2.xml'])).toContain('<p:push dir="r"/>')
  const restored = returnSlides(bytes).graph
  const [start, end] = slideRows(restored, restored.getPages()[0].id).flat()
  expect(start.slide?.transition).toEqual(first.slide?.transition)
  expect(start.slide?.notes).toBe('Memo')
  expect(end.slide?.transition).toBeNull()
})
test('a presenter returns edited text, notes and slide order to an editable file without modifying the original', async () => {
  const parts = await speakerCopy()
  function edit(path: string, before: string, after: string) {
    const text = strFromU8(parts[path])
    expect(text).toContain(before)
    parts[path] = strToU8(text.replace(before, after))
  }
  edit('ppt/slides/slide1.xml', 'Launch', 'Поставка &amp; срок')
  edit('ppt/notesSlides/notesSlide1.xml', 'Memo', 'На среду')
  const path = 'ppt/presentation.xml'
  const xml = strFromU8(parts[path])
  const ids = Array.from(xml.match(/<p:sldId\s[^>]+\/>/g) ?? [])
  expect(ids).toHaveLength(2)
  parts[path] = strToU8(xml.replace(ids[0], '').replace(ids[1], ids[1] + ids[0]))
  const { graph } = returnSlides(zipSync(parts))
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const slides = slideRows(copy, copy.getPages()[0].id).flat()
  expect(slides.map((s) => s.slide?.notes)).toEqual(['Later', 'На среду'])
  const layers = copy.getChildren(slides[1].id)
  expect(layers.some((n) => n.type === 'RECTANGLE')).toBe(true)
  const title = expectDefined(layers.find((n) => n.text === 'Поставка & срок'))
  expect(title.type).toBe('TEXT')
  expect(title.fontFamily).toBe('Inter')
  expect(title.fontSize).toBeGreaterThan(30)
})
test('an external slide reference, duplicate or broken deck cannot turn into a partial download', async () => {
  const parts = await speakerCopy()
  const path = 'ppt/_rels/presentation.xml.rels'
  const original = strFromU8(parts[path])
  for (const target of [
    'https://example.org/slide1.xml',
    'slides/slide2.xml',
    'slides/slide999.xml'
  ]) {
    parts[path] = strToU8(original.replace('slides/slide1.xml', target))
    expect(() => returnSlides(zipSync(parts))).toThrow()
  }
})

test('a speaker recovers two independent layers in a resized group, their embedded PNG, and no remote image', async () => {
  const parts = await speakerCopy()
  const page = 'ppt/slides/slide1.xml'
  const rel = 'ppt/slides/_rels/slide1.xml.rels'
  const { toUint8Array } = await import('js-base64')
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  )
  parts['ppt/media/logo.png'] = png.slice()
  parts[rel] = strToU8(
    strFromU8(parts[rel]).replace(
      '</Relationships>',
      '<Relationship Id="logo" Target="../media/logo.png" Type="urn:rel/image"/><Relationship Id="external" TargetMode="External" Target="https://example.org/protected.png" Type="urn:rel/image"/></Relationships>'
    )
  )
  const pic = (id: string) =>
    '<p:pic><p:blipFill><a:blip r:embed="' +
    id +
    '"/></p:blipFill><p:spPr><a:xfrm><a:off x="95250" y="190500"/><a:ext cx="476250" cy="476250"/></a:xfrm></p:spPr></p:pic>'
  const group =
    '<p:grpSp><p:grpSpPr><a:xfrm><a:off x="952500" y="952500"/><a:ext cx="1905000" cy="1905000"/><a:chOff x="0" y="0"/><a:chExt cx="952500" cy="952500"/></a:xfrm></p:grpSpPr>' +
    pic('logo') +
    pic('logo') +
    '</p:grpSp>'
  parts[page] = strToU8(
    strFromU8(parts[page]).replace('</p:spTree>', group + pic('external') + '</p:spTree>')
  )
  const { graph, skipped } = returnSlides(zipSync(parts))
  expect(skipped).toBe(1)
  const again = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const [slide] = slideRows(again, again.getPages()[0].id).flat()
  const container = expectDefined(again.getChildren(slide.id).find((n) => n.type === 'GROUP'))
  expect(container.x).toBeCloseTo(100, 1)
  const images = again.getChildren(container.id)
  expect(images.length).toBe(2)
  expect(images[0].x).toBeCloseTo(20, 1)
  expect(images[0].width).toBeCloseTo(100, 1)
  expect(again.images.get(images[0].fills[0].imageHash ?? '')).toEqual(png)
})

test('184 | the presenter detects an external asset on a master without leaking its signed URL', async () => {
  const parts = await speakerCopy()
  parts['ppt/slideMasters/_rels/slideMaster9.xml.rels'] = strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId8" TargetMode="External" Target="https://media.example.org/logo?private=secret"/></Relationships>'
  )
  expect(returnSlides(zipSync(parts)).external).toEqual([
    'ppt/slideMasters/_rels/slideMaster9.xml.rels#rId8'
  ])
})

test('184 | travellers open two slides and a local demo from one package, with no speaker notes or external downloads', async () => {
  const { audienceBundle } = await import('@/app/editor/handoff/audience-bundle')
  const { offlineDeck } = await import('@/app/editor/handoff/deck')
  const html = await offlineDeck(
    ['a', 'b'],
    async () => 'data:image/png;base64,YQ==',
    () => true,
    false,
    new Map([['b', '<p>Checkout</p>']])
  )
  const parts = await speakerCopy(false)
  const packed = unzipSync(await audienceBundle(zipSync(parts), html, 2))
  expect(strFromU8(packed['index.html'])).toContain('Checkout')
  expect(strFromU8(packed['index.html'])).toContain('flow-1')
  expect(strFromU8(packed.SHA256SUMS)).toContain('slides.pptx')
  const safe = unzipSync(packed['slides.pptx'])
  for (const [key, bytes] of Object.entries(safe))
    if (key.endsWith('.xml')) expect(strFromU8(bytes)).not.toMatch(/Memo|Later/)
  await expect(audienceBundle(zipSync(await speakerCopy()), html, 2)).rejects.toThrow()
  parts['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = strToU8(
    '<Relationships><Relationship TargetMode="External" Target="https://example.test/image"/></Relationships>'
  )
  await expect(audienceBundle(zipSync(parts), html, 2)).rejects.toThrow()
})
