import { test, expect } from 'bun:test'

import { musicPhase, score } from '@/app/collab/workshop-music'

test('late arrivals hear the same bar at the server position and independent copies can be silenced locally', () => {
  const host = score('grove', 24000)
  const guest = score('grove', 24000)
  expect(musicPhase(19250)).toBe(3.25)
  const frame = musicPhase(19250) * 24000
  expect(guest.slice(frame, frame + 512)).toEqual(host.slice(frame, frame + 512))
  expect(guest.length).toBe(8 * 24000)
  guest.fill(0)
  expect(host.some((sample) => sample > 0.05)).toBe(true)
  expect(host.every((sample) => Math.abs(sample) < 0.2)).toBe(true)
  expect(score('rain', 24000)[224]).not.toBe(host[224])
})
