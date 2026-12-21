import { checkPCM, cueWindow, type Cue } from './soundtrack'
import { seek, type MotionKey } from './timeline'

export type Soundtrack = Cue & { file: File; volume: number; context: AudioContext }

/** Read media time even if the audio device suspends while the UI keeps repainting. */
export function mediaClock(context: Pick<AudioContext, 'currentTime'> | undefined, resume = 0) {
  const now = context ? () => context.currentTime * 1000 : () => performance.now()
  const origin = now()
  return () => resume + Math.max(0, now() - origin)
}
export async function soundtrack(
  stream: MediaStream | null,
  sound: Soundtrack,
  duration: number,
  position = 0
) {
  const { file, context, offset, volume } = sound
  if (
    !file.size ||
    file.size > 16 * 1024 * 1024 ||
    !Number.isFinite(offset) ||
    offset < 0 ||
    offset >= duration ||
    !Number.isFinite(volume) ||
    volume < 0 ||
    volume > 100
  )
    throw new Error('Invalid soundtrack')
  const bytes = await file.arrayBuffer()
  checkPCM(new DataView(bytes))
  const source = context.createBufferSource()
  source.buffer = await context.decodeAudioData(bytes)
  const gain = context.createGain()
  gain.gain.value = volume / 100
  if (stream) {
    const out = context.createMediaStreamDestination()
    source.connect(gain).connect(out)
    for (const track of out.stream.getAudioTracks()) stream.addTrack(track)
  } else source.connect(gain).connect(context.destination)
  const cue = cueWindow(sound, source.buffer.duration * 1000, duration, position)
  return () => {
    if (cue)
      source.start(context.currentTime + cue.delay / 1000, cue.start / 1000, cue.length / 1000)
  }
}

/** Record only the selected artwork, without screen capture or microphone access. */
export async function recordMotion(
  image: HTMLImageElement,
  keys: MotionKey[],
  format: 'webm' | 'mp4' | 'gif',
  signal: AbortSignal,
  fps: 30 | 60 = 30,
  sound?: Soundtrack
) {
  const mimeType = 'video/' + format
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(image.naturalWidth / 2) * 2
  canvas.height = Math.ceil(image.naturalHeight / 2) * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  const duration = keys[keys.length - 1].ms
  const paint = (time: number) => {
    const frame = seek(keys, time)
    ctx.globalAlpha = 1
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.globalAlpha = frame.opacity
    ctx.drawImage(image, (canvas.width * frame.x) / 100, (canvas.height * frame.y) / 100)
  }
  signal.throwIfAborted()
  paint(0)
  if (format === 'gif') {
    const { encodePreview } = await import('./gif')
    return encodePreview(
      canvas.width,
      canvas.height,
      duration,
      (ms) => {
        paint(ms)
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data
      },
      signal
    )
  }
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    const { encodeMotion } = await import('./encode-motion')
    const result = await encodeMotion({
      canvas,
      format,
      signal,
      duration,
      fps,
      paint,
      sound,
      Encoder: VideoEncoder,
      Frame: VideoFrame
    })
    if (result) return result
  }
  if (!('MediaRecorder' in globalThis) || !MediaRecorder.isTypeSupported(mimeType))
    throw new Error('Unsupported codec')
  const stream = canvas.captureStream(fps)
  try {
    const play = sound ? await soundtrack(stream, sound, duration) : undefined
    signal.throwIfAborted()
    const writer = new MediaRecorder(stream, { mimeType })
    const chunks: Blob[] = []
    await new Promise<void>((resolve, reject) => {
      let handle = 0
      let elapsed: (() => number) | undefined
      const timeout = setTimeout(() => {
        finish()
        reject(new Error('Recording timed out'))
      }, duration + 12000)
      const finish = () => {
        clearTimeout(timeout)
        cancelAnimationFrame(handle)
        signal.removeEventListener('abort', cancel)
        if (writer.state !== 'inactive') writer.stop()
      }
      const cancel = () => {
        finish()
        reject(signal.reason instanceof Error ? signal.reason : new Error('Recording aborted'))
      }
      signal.addEventListener('abort', cancel, { once: true })
      writer.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      writer.onerror = () => {
        finish()
        reject(new Error('Recording failed'))
      }
      writer.onstop = () => resolve()
      // High-resolution encoders can need longer than a short clip to start.
      // Keep presenting the first frame until the recorder accepts media.
      writer.onstart = () => {
        if (signal.aborted || writer.state !== 'recording' || elapsed !== undefined) return
        elapsed = mediaClock(undefined)
      }
      writer.start()
      // Audio packets are already being captured while the video encoder warms up.
      if (play) {
        elapsed = mediaClock(sound?.context)
        play()
      }
      const flushMs = canvas.width * canvas.height > 4000000 ? 180 : 50
      let lastFrameSent = false
      function step() {
        const ms = elapsed?.() ?? 0
        if (document.hidden) {
          finish()
          reject(new Error('Page hidden'))
          return
        }
        paint(ms)
        // Let the compositor publish the final canvas before stopping the recorder.
        if (ms >= duration) {
          if (lastFrameSent && ms >= duration + flushMs) {
            finish()
            return
          }
          lastFrameSent = true
          const track = stream.getVideoTracks().at(0)
          if (track && 'requestFrame' in track && typeof track.requestFrame === 'function')
            track.requestFrame()
        }
        handle = requestAnimationFrame(step)
      }
      step()
    })
    signal.throwIfAborted()
    const blob = new Blob(chunks, { type: mimeType })
    if (!blob.size) throw new Error('Empty video')
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    for (const track of stream.getTracks()) track.stop()
  }
}
