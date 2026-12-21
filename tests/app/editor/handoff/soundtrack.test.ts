import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { mixTracks, readSoundtrack, writeSoundtrack } from '@/app/editor/handoff/soundtrack'

test('shared audio follows its frame through .fig, can be removed and restored without affecting unrelated metadata', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph } = editor
  const other = { pluginId: 'brand', key: 'theme', value: 'blue' }
  const n = graph.createNode('FRAME', graph.getPages()[0].id, { pluginData: [other] })
  const bytes = new Uint8Array(46)
  bytes.set([
    82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31,
    0, 0, 128, 62, 0, 0, 2, 0, 16, 0, 100, 97, 116, 97, 2, 0, 0, 0, 123, 0
  ])
  const voice = bytes.slice()
  new DataView(voice.buffer).setInt16(44, -23, true)
  const mix = mixTracks([bytes.buffer, voice.buffer])
  expect(new DataView(mix.buffer).getInt16(44, true)).toBe(50)
  expect(bytes[44]).toBe(123)
  new DataView(voice.buffer).setUint32(24, 44100, true)
  expect(() => mixTracks([bytes.buffer, voice.buffer])).toThrow()
  const sound = { bytes, offset: 200, volume: 65 }
  const bad = {
    pluginId: 'mglabs-handoff',
    key: 'soundtrack',
    value: JSON.stringify({ data: 'A', offset: 0, volume: 70 })
  }
  graph.updateNode(n.id, { pluginData: [other, bad] })
  expect(readSoundtrack(n)).toBeUndefined()
  expect(() => writeSoundtrack(n, { ...sound, bytes: new Uint8Array(1048577) })).toThrow()
  expect(() => writeSoundtrack(n, { ...sound, volume: 105 })).toThrow()
  expect(() => writeSoundtrack(n, { ...sound, bytes: new Uint8Array(46) })).toThrow()
  graph.updateNode(n.id, { pluginData: writeSoundtrack(n, sound) })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(readSoundtrack(copy.getChildren(copy.getPages()[0].id)[0])).toEqual(sound)
  editor.updateNodeWithUndo(n.id, { pluginData: writeSoundtrack(n) }, 'Remove')
  expect(n.pluginData).toEqual([other])
  editor.undo.undo()
  expect(readSoundtrack(n)).toEqual(sound)
})

test('a sound editor trims a cue, moves it after the title and seeks before, inside and after the active range', async () => {
  const { cueWindow } = await import('@/app/editor/handoff/soundtrack')
  const cue = { offset: 300, trim: 125, length: 600 }
  expect(cueWindow(cue, 1200, 2000, 0)).toEqual({ delay: 300, start: 125, length: 600 })
  expect(cueWindow(cue, 1200, 2000, 550)).toEqual({ delay: 0, start: 375, length: 350 })
  expect(cueWindow(cue, 1200, 2000, 950)).toBeNull()
  expect(cueWindow(cue, 1200, 800, 0)?.length).toBe(500)
  expect(cueWindow(cue, 500, 1800, 0)?.length).toBe(375)
  expect(() => cueWindow({ ...cue, trim: 1300 }, 1200, 2000, 0)).toThrow()
  expect(cueWindow({ offset: 100 }, 1200, 2000, 0)).toEqual({ delay: 100, start: 0, length: 1200 })
})

test('shared audio preview and recorded video hold the same frame across a device suspension and resume from the seek position', async () => {
  const { mediaClock } = await import('@/app/editor/handoff/record-motion')
  const audio = { currentTime: 8 }
  const preview = mediaClock(audio, 240)
  const exportTime = mediaClock(audio)
  audio.currentTime += 0.25
  expect(preview()).toBe(490)
  expect(exportTime()).toBe(250)
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 20)
  })
  expect(preview()).toBe(490)
  expect(exportTime()).toBe(250)
  audio.currentTime += 0.5
  expect(preview()).toBe(990)
  expect(exportTime()).toBe(750)
})
