import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// Synthetic local pixels, no network. Only the canvas and the provider transport are emulated.
import { fromUint8Array } from 'js-base64'

import { askModel } from '@/app/ai/models/ask'
import { prepareMaterials, modelInput } from '@/app/editor/handoff/model-material'
import { soundtrack } from '@/app/editor/handoff/record-motion'

const png = execFileSync('magick', [
  '-size',
  '48x24',
  'xc:red',
  '-set',
  'comment',
  'confidential',
  'png:-'
])
const csv = new File(['Product,Price\nTea,12'], 'internal.csv', { type: 'text/csv' })
const photo = new File([png], 'confidential.png', { type: 'image/png' })
let pixels,
  closed = 0
globalThis.createImageBitmap = async (file) => ({
  width: 48,
  height: 24,
  bytes: Buffer.from(await file.arrayBuffer()),
  close() {
    closed++
  }
})
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      fillRect() {
        pixels = null
      },
      drawImage(bitmap) {
        pixels = execFileSync(
          'magick',
          ['png:-', '-background', 'white', '-alpha', 'remove', '-strip', 'png:-'],
          { input: bitmap.bytes }
        )
      }
    }),
    toBlob(cb) {
      cb(new Blob([pixels], { type: 'image/png' }))
    }
  })
}
const calls = []
const runtime = {
  kind: 'direct',
  model: {},
  role: {
    connection: { providerID: 'openai' },
    profile: { maxOutputTokens: 8000, thinkingLevel: 'off' }
  }
}
async function submit(batch, vision, signal) {
  const { source, images } = modelInput(batch, true, vision)
  return askModel(
    runtime,
    { text: 'Read' + source, images, signal, thinking: 'off' },
    {
      generate: async (req) => {
        calls.push(req.messages[0].content)
        return { text: 'Tea 12' }
      }
    }
  )
}
const batch = await prepareMaterials([csv, photo])
assert.equal(closed, 1)
assert.throws(() => modelInput(batch, false, true))
const cancel = new AbortController()
cancel.abort()
await assert.rejects(submit(batch, true, cancel.signal), { name: 'AbortError' })
const next = new AbortController()
await assert.rejects(submit(batch, false, next.signal), /Cannot attach/)
assert.equal(calls.length, 0)
assert.equal(await submit(batch, true, next.signal), 'Tea 12')
assert.equal(calls.length, 1)
const [text, img] = calls[0]
assert.ok(text.text.includes('Tea,12') && !text.text.includes('internal.csv'))
assert.equal(img.type, 'file')
assert.equal(img.mediaType, 'image/png')
assert.ok(!Buffer.from(img.data).includes('confidential'))
assert.equal(batch.image.preview.split(',')[1], fromUint8Array(img.data))
assert.equal(batch.image.preview.split(',')[0], 'data:image/png;base64')
const rgb = execFileSync('magick', ['png:-', '-depth', '8', 'rgb:-'], { input: img.data })
assert.deepEqual([...rgb.subarray(0, 3)], [255, 0, 0])
process.stdout.write(
  'PASS F131 CSV and PNG, cancelled and incompatible requests withheld, one matching image without metadata\n'
)
const wav = Buffer.alloc(44 + 16000)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(16000, 40)
const starts = [],
  gain = { gain: { value: 0 }, connect: (target) => target }
const context = {
  currentTime: 4,
  createBufferSource: () => ({ start: (...args) => starts.push(args), connect: (g) => g }),
  createGain: () => gain,
  decodeAudioData: async (bytes) => ({ duration: (bytes.byteLength - 44) / 16000 })
}
const sound = {
  context,
  file: new File([wav], 'tone.wav'),
  volume: 40,
  offset: 500,
  trim: 100,
  length: 600
}
for (const position of [0, 750, 1100]) (await soundtrack(null, sound, 2000, position))()
assert.deepEqual(starts, [
  [4.5, 0.1, 0.6],
  [4, 0.35, 0.35]
])
assert.equal(gain.gain.value, 0.4)
process.stdout.write(
  'PASS F062 40% gain, 500 ms offset, seek resumes remaining 350 ms, no start after cue\n'
)
