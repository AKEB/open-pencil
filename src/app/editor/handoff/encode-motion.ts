import {
  AudioBufferSource,
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  canEncodeAudio
} from 'mediabunny'

import type { Soundtrack } from './record-motion'
import { checkPCM, cueWindow } from './soundtrack'

const sampleRate = 48000
const audioOptions = { numberOfChannels: 2, sampleRate, bitrate: 128000 }
async function mix(sound: Soundtrack, duration: number) {
  const { file, volume } = sound
  if (!file.size || file.size > 16 * 1024 * 1024 || !(volume >= 0 && volume <= 100))
    throw new Error('Invalid audio')
  const bytes = await file.arrayBuffer()
  checkPCM(new DataView(bytes))
  const context = new OfflineAudioContext(2, Math.ceil((duration * sampleRate) / 1000), sampleRate)
  const clip = await context.decodeAudioData(bytes)
  const cue = cueWindow(sound, clip.duration * 1000, duration, 0)
  if (!cue) throw new Error('Empty audio')
  const source = context.createBufferSource()
  source.buffer = clip
  const gain = context.createGain()
  gain.gain.value = volume / 100
  source.connect(gain).connect(context.destination)
  source.start(cue.delay / 1000, cue.start / 1000, cue.length / 1000)
  return context.startRendering()
}

interface Movie {
  Encoder: typeof VideoEncoder
  Frame: typeof VideoFrame
  canvas: HTMLCanvasElement
  format: 'webm' | 'mp4'
  paint: (ms: number) => void
  duration: number
  fps: 30 | 60
  signal: AbortSignal
  sound?: Soundtrack
}
async function flushFrames(encoder: VideoEncoder) {
  const maxFlushMs = 30000
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Video encoder stopped responding')), maxFlushMs)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function framesToTrack(
  { canvas, paint, fps, duration, signal, Encoder, Frame }: Movie,
  video: EncodedVideoPacketSource,
  config: VideoEncoderConfig
) {
  const count = Math.ceil((duration * fps) / 1000)
  // Keep at most 64 MiB of source RGBA pixels in flight (two frames at UHD).
  const batch = Math.max(
    1,
    Math.min(6, Math.floor((64 * 1024 * 1024) / (canvas.width * canvas.height * 4)))
  )
  const stamp = (n: number) => Math.round((n * 1000000) / fps)
  let failure: Error | undefined
  const checkFailure = () => {
    if (failure) throw failure
  }
  let packets = 0
  const pending: { packet: EncodedPacket; meta?: EncodedVideoChunkMetadata }[] = []
  const encoder = new Encoder({
    output(chunk, meta) {
      pending.push({ packet: EncodedPacket.fromEncodedChunk(chunk), meta })
    },
    error(error) {
      failure = error
    }
  })
  const stop = () => {
    if (encoder.state !== 'closed') encoder.close()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    encoder.configure(config)
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      checkFailure()
      paint(count === 1 ? 0 : (duration * i) / (count - 1))
      const frame = new Frame(canvas, {
        timestamp: stamp(i),
        duration: stamp(i + 1) - stamp(i)
      })
      try {
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })
      } finally {
        frame.close()
      }
      // Bound outstanding raw frames. A dequeue event can be absent until a flush in WebKit.
      if ((i + 1) % batch === 0 || i + 1 === count) {
        await flushFrames(encoder)
        checkFailure()
        for (const item of pending) {
          await video.add(item.packet, item.meta)
          packets++
        }
        pending.length = 0
      }
    }
    if (packets !== count) throw new Error('Incomplete animation')
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
// Drive the encoder from presentation time. Slow frames change the time to export, not the clip.
export async function encodeMotion(movie: Movie) {
  const { canvas, format, duration, fps, signal, sound } = movie
  const mp4 = format === 'mp4'
  const codec = mp4 ? 'avc' : 'vp8'
  const audioCodec = mp4 ? 'aac' : 'opus'
  const { width, height } = canvas
  const bitrate = Math.max(1500000, Math.min(40000000, Math.ceil(width * height * fps * 0.1)))
  const config: VideoEncoderConfig = {
    codec: mp4 ? (width * height > 2073600 ? 'avc1.640034' : 'avc1.42002a') : 'vp8',
    width,
    height,
    bitrate,
    framerate: fps,
    latencyMode: 'quality'
  }
  if (!(await movie.Encoder.isConfigSupported(config)).supported) return null
  if (sound && !(await canEncodeAudio(audioCodec, audioOptions))) return null
  const track = sound ? await mix(sound, duration) : undefined
  signal.throwIfAborted()
  const target = new BufferTarget()
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target
  })
  const video = new EncodedVideoPacketSource(codec)
  output.addVideoTrack(video, { frameRate: fps })
  const audio = track
    ? new AudioBufferSource({ codec: audioCodec, bitrate: audioOptions.bitrate })
    : null
  if (audio) output.addAudioTrack(audio)
  try {
    await output.start()
    if (audio && track) {
      await audio.add(track)
      audio.close()
    }
    await framesToTrack(movie, video, config)
    signal.throwIfAborted()
    await output.finalize()
  } catch (error) {
    await output.cancel().catch(() => undefined)
    throw error
  }
  signal.throwIfAborted()
  if (!target.buffer?.byteLength) throw new Error('Empty video')
  return new Uint8Array(target.buffer)
}
