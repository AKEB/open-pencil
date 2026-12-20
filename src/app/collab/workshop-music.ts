export type Track = 'grove' | 'rain'
const notes = {
  grove: [60, 64, 67, 72, 69, 67, 64, 62, 57, 60, 64, 67, 65, 64, 60, 55],
  rain: [62, 69, 72, 76, 69, 72, 67, 64, 60, 67, 71, 74, 67, 71, 65, 60]
}
export const loopSeconds = 8
export function musicPhase(positionMs: number) {
  return (positionMs / 1000) % loopSeconds
}
// Local synthesis keeps every listener on the same original loop without remote media requests.
export function score(track: Track, rate: number) {
  const result = new Float32Array(rate * loopSeconds)
  const phrase = notes[track]
  for (let i = 0; i < result.length; i++) {
    const beat = Math.floor((i * 2) / rate)
    const t = i / rate - beat / 2
    const envelope = Math.min(1, t * 80, (0.5 - t) * 20) * Math.exp(-5 * t)
    const angle = 2 * Math.PI * 440 * 2 ** ((phrase[beat] - 69) / 12) * t
    result[i] =
      0.12 * envelope * (Math.sin(angle) + 0.2 * Math.sin(angle * 2) + 0.35 * Math.sin(angle / 2))
  }
  return result
}

// Position comes from the room, while output and mute belong to just this listener.
export class WorkshopPlayer {
  private source?: AudioBufferSourceNode
  private started = 0
  private revision?: string | null
  private readonly output: AudioNode
  private readonly context: AudioContext
  constructor(context: AudioContext, output: AudioNode = context.destination) {
    this.context = context
    this.output = output
  }
  get positionMs() {
    return this.source ? (this.context.currentTime - this.started) * 1000 : 0
  }
  stop() {
    this.source?.stop()
    this.source?.disconnect()
    this.source = undefined
  }
  update(next: {
    running: boolean
    track: Track | null
    revision: string | null
    positionMs: number
  }) {
    if (!next.running || !next.track) {
      this.stop()
      return
    }
    if (
      this.source &&
      next.revision === this.revision &&
      Math.abs(this.positionMs - next.positionMs) < 200
    )
      return
    this.stop()
    const samples = score(next.track, 24000)
    const buffer = this.context.createBuffer(1, samples.length, 24000)
    buffer.copyToChannel(samples, 0)
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(this.output)
    source.start(0, musicPhase(next.positionMs))
    this.source = source
    this.started = this.context.currentTime - next.positionMs / 1000
    this.revision = next.revision
  }
}
