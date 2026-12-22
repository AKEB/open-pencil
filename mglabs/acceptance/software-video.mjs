// Run in an isolated Bun process. ImageMagick supplies lossily encoded VP8 keyframes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import { Input, ALL_FORMATS, BufferSource, EncodedPacketSink } from 'mediabunny'

import { recordMotion } from '@/app/editor/handoff/record-motion'

const width = 160,
  height = 90
const cache = new Map()
function vp8(left) {
  if (!cache.has(left)) {
    const input = Buffer.alloc(width * height * 3, 255)
    for (let y = 0; y < height; y++) input.fill(20, (y * width + left) * 3, (y + 1) * width * 3)
    const bytes = execFileSync(
      'magick',
      ['-size', width + 'x' + height, '-depth', '8', 'rgb:-', '-quality', '75', 'webp:-'],
      { input }
    )
    assert.equal(bytes.toString('ascii', 12, 16), 'VP8 ')
    cache.set(left, bytes.subarray(20, 20 + bytes.readUInt32LE(16)))
  }
  return cache.get(left)
}
function center(data) {
  const header = Buffer.alloc(20)
  header.write('RIFF')
  header.writeUInt32LE(12 + data.length + (data.length % 2), 4)
  header.write('WEBPVP8 ', 8)
  header.writeUInt32LE(data.length, 16)
  const input = Buffer.concat([header, data, Buffer.alloc(data.length % 2)])
  return execFileSync('magick', ['webp:-', '-depth', '8', 'rgb:-'], { input })[
    ((width * height) / 2 + width / 2) * 3
  ]
}
let left = 0
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      fillRect() {
        left = 0
      },
      drawImage(image, x) {
        assert.equal(image.naturalWidth, width)
        left = Math.round(x)
      }
    })
  })
}
globalThis.VideoFrame = class {
  constructor(canvas, timing) {
    assert.equal(canvas.width, width)
    Object.assign(this, timing, { left })
  }
  close() {
    this.closed = true
  }
}
globalThis.EncodedVideoChunk = class {
  constructor(frame) {
    const bytes = vp8(frame.left)
    this.timestamp = frame.timestamp
    this.duration = frame.duration
    this.type = 'key'
    this.byteLength = bytes.length
    this.bytes = bytes
  }
  copyTo(dest) {
    dest.set(this.bytes)
  }
}
globalThis.VideoEncoder = class {
  static async isConfigSupported(config) {
    return { supported: config.codec === 'vp8' }
  }
  constructor({ output }) {
    this.output = output
  }
  configure(config) {
    assert.equal(config.framerate, 60)
    this.state = 'configured'
  }
  encode(frame) {
    this.output(new EncodedVideoChunk(frame), {
      decoderConfig: { codec: 'vp8', codedWidth: width, codedHeight: height }
    })
  }
  async flush() {
    assert.equal(this.state, 'configured')
  }
  close() {
    this.state = 'closed'
  }
}
const bytes = await recordMotion(
  { naturalWidth: width, naturalHeight: height },
  [
    { ms: 0, x: 0, y: 0, opacity: 1 },
    { ms: 30000, x: 100, y: 0, opacity: 1 }
  ],
  'webm',
  new AbortController().signal,
  60
)
const movie = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) })
const track = await movie.getPrimaryVideoTrack()
const sink = new EncodedPacketSink(track)
let count = 0
const samples = []
for await (const packet of sink.packets()) {
  assert.ok(Math.abs(packet.timestamp - count / 60) < 0.0011)
  if ([0, 450, 1350, 1799].includes(count)) samples.push(center(packet.data))
  count++
}
assert.equal(count, 1800)
assert.ok(samples[0] < 40 && samples[1] < 40 && samples[2] > 240 && samples[3] > 240)
assert.ok(Math.abs((await movie.computeDuration()) - 30) < 0.002)
if (process.argv[2]) await Bun.write(process.argv[2], bytes)
process.stdout.write(
  'PASS F058 F060 WebM 30s, 1800 VP8 frames, all 60 fps timestamps, decoded samples ' +
    samples.join(',') +
    '\n'
)
