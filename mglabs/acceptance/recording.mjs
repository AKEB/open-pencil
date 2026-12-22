import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { Input, ALL_FORMATS, BufferSource } from 'mediabunny'

for (const file of process.argv.slice(2)) {
  const movie = new Input({ formats: ALL_FORMATS, source: new BufferSource(await readFile(file)) })
  try {
    const video = await movie.getPrimaryVideoTrack()
    assert.ok(video)
    assert.ok(await movie.getPrimaryAudioTrack())
    const stats = await video.computePacketStats()
    assert.equal(stats.packetCount, 1800)
    assert.ok(Math.abs(stats.averagePacketRate - 60) < 0.5)
    const container = await movie.computeDuration()
    const duration = (await video.computeDuration()) - (await video.getFirstTimestamp())
    assert.ok(Math.abs(duration - 30) < 0.06, JSON.stringify({ duration, stats }))
    process.stdout.write(
      'PASS ' +
        file +
        ' ' +
        JSON.stringify({
          frames: stats.packetCount,
          fps: stats.averagePacketRate,
          duration,
          container,
          audio: true
        }) +
        '\n'
    )
  } finally {
    movie.dispose()
  }
}
