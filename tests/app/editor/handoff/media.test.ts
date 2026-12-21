import { expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { branchEntry, readBranches, processor, type Branches } from '@/app/editor/handoff/branches'
import { mediaEntry, mediaClip, playbackCue } from '@/app/editor/handoff/media'
import { offlineHTML } from '@/app/editor/handoff/offline'
import { encodeScrollKeys } from '@/app/editor/handoff/presentation'

test('seeking across a cue twice only advances once per showing and replay arms it again', () => {
  for (let i = 0; i < 2; i++) {
    const tick = playbackCue(2)
    expect([1, 2.1, 1, 3].map((t) => tick(t))).toEqual([false, true, false, false])
  }
  const end = playbackCue(0)
  expect([end(1), end(3, true), end(3, true)]).toEqual([false, true, false])
})

test('only embedded media can reopen in a shared prototype and a neighbouring annotation is retained', async () => {
  await initCodec()
  const g = new SceneGraph()
  const n = g.createNode('FRAME', g.getPages()[0].id, {
    pluginData: [{ pluginId: 'mglabs-handoff', key: 'note:1', value: 'Spacing' }]
  })
  const clip = { data: 'data:audio/wav;base64,UklGRg==', cue: 1, target: '' }
  expect(() =>
    mediaEntry(n, JSON.stringify({ ...clip, data: 'https://example.org/video' }))
  ).toThrow()
  g.updateNode(n.id, { pluginData: mediaEntry(n, JSON.stringify(clip)) })
  const graph = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const reopened = expectDefined(graph.getNode(n.id))
  expect(mediaClip(reopened)).toEqual(clip)
  expect(mediaEntry(reopened).filter((e) => e.pluginId === 'mglabs-handoff')).toEqual([
    { pluginId: 'mglabs-handoff', key: 'note:1', value: 'Spacing' }
  ])
})

test('an offline recipient can play the selected clip, while the public projection never carries media', () => {
  const media = { data: 'data:audio/wav;base64,UklGRg==', cue: 0, to: 1 }
  const slide = { image: 'data:image/png;base64,AA==', links: [], media }
  const html = offlineHTML([slide, { image: slide.image, links: [] }])
  expect(html).toContain('<video')
  expect(html).toContain('media-src data:')
  expect(html).not.toContain('autoplay')
  expect(encodeScrollKeys(slide)).not.toHaveProperty('media')
  for (const data of [
    'https://example.org/video',
    'data:audio/wav;base64,AA" onload="x',
    'data:text/html;base64,AA=='
  ])
    expect(() => offlineHTML([{ ...slide, media: { ...media, data, to: 0 } }])).toThrow()
  expect(() => offlineHTML([slide])).toThrow()
})

test('a producer can edit one grade without recomputing a sibling, switch takes and reopen them for both picture and movie', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const n = graph.createNode('FRAME', graph.getPages()[0].id)
  const tree: Branches = {
    input: { exposure: 0, contrast: 0, saturation: 0 },
    nodes: [
      { parent: 0, channel: 'exposure', amount: 0.2 },
      { parent: 1, channel: 'contrast', amount: 0.4 },
      { parent: 1, channel: 'saturation', amount: -1 },
      { parent: 2, channel: 'contrast', amount: 0.7 }
    ],
    output: 3
  }
  const render = processor()
  const first = render(tree)
  tree.nodes[1].amount = -0.1
  const second = render(tree)
  expect(second[3]).toBe(first[3])
  expect(second[4]).not.toBe(first[4])
  expect(second[4].contrast).toBeCloseTo(0.6)
  tree.input.exposure = 0.5
  const third = render(tree)
  expect(third[3].exposure).toBe(0.7)
  expect(third[4].exposure).toBe(0.7)
  expect(third[3].saturation).toBe(-1)
  expect(third[4].saturation).toBe(0)
  const clip = {
    data: 'data:video/mp4;base64,AAAA',
    target: '',
    cue: 0,
    captions: '0 1 First\n1.02 2.4 Next',
    loop: true
  }
  graph.updateNode(n.id, { pluginData: mediaEntry(n, JSON.stringify(clip)) })
  graph.updateNode(n.id, { pluginData: branchEntry(n, tree, true) })
  graph.updateNode(n.id, {
    pluginData: branchEntry(n, tree, false),
    fills: [
      {
        type: 'IMAGE',
        visible: true,
        opacity: 1,
        color: { r: 1, g: 1, b: 1, a: 1 },
        imageHash: '0123456789abcdef0123456789abcdef01234567',
        filters: third[3]
      }
    ]
  })
  const reopened = expectDefined(
    (await parseFigFile((await exportFigFile(graph)).slice().buffer)).getNode(n.id)
  )
  expect(mediaClip(reopened)).toEqual(clip)
  expect(readBranches(reopened, true)).toEqual(tree)
  expect(readBranches(reopened, false)).toEqual(tree)
  expect(() =>
    render({ ...tree, nodes: [{ parent: 1, channel: 'contrast', amount: 0 }] })
  ).toThrow()
  expect(() =>
    mediaEntry(n, JSON.stringify({ ...clip, captions: '0 3 Intro\n2 4 Conflict' }))
  ).toThrow()
  const html = offlineHTML([
    { image: 'data:image/png;base64,AA==', links: [], media: { ...clip, levels: third[3] } }
  ])
  expect(html).toContain('saturate(0)')
  expect(html).toContain('data:text/vtt;base64,')
  expect(html).toContain('loop controls')
})

test('a colorist previews a monochrome branch, resets to original and catches invalid input before execution', async () => {
  const { processor } = await import('@/app/editor/handoff/branches')
  const input = { exposure: 0, contrast: 0.5, saturation: 0.5 }
  const run = processor()
  const mono = { channel: 'monochrome' as const, amount: 1, parent: 0 }
  expect(
    run({ input, nodes: [mono, { channel: 'reset', amount: 0, parent: 1 }], output: 2 })
  ).toEqual([input, { ...input, saturation: -1 }, input])
  expect(() => run({ input, nodes: [{ ...mono, amount: -1 }], output: 1 })).toThrow()
  expect(() => run({ input, nodes: [{ ...mono, parent: 1 }], output: 1 })).toThrow()
})
