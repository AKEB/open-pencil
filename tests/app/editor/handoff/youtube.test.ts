import { test, expect } from 'bun:test'

import { clipId, playerURL } from '@/app/editor/handoff/youtube'

test('a speaker can attach one clip, never a playlist, arbitrary iframe or tracking link', () => {
  const id = 'AbC_dE-f123'
  for (const link of [
    'https://youtu.be/' + id + '?si=private',
    'https://www.youtube.com/watch?v=' + id + '&list=private',
    'https://youtube.com/shorts/' + id,
    'https://www.youtube-nocookie.com/embed/' + id
  ]) {
    expect(clipId(link)).toBe(id)
    expect(playerURL(clipId(link) ?? '')).toBe('https://www.youtube-nocookie.com/embed/' + id)
  }
  for (const link of [
    'https://youtu.be.attacker.invalid/' + id,
    'https://a@youtu.be/' + id,
    'https://youtu.be:8888/' + id,
    'https://youtube.com/watch?v=' + id + '&v=' + id,
    'https://youtube.com/playlist?list=' + id,
    'https://youtu.be/a/b',
    'http://youtu.be/' + id,
    'https://youtu.be/' + id + '%3F',
    'data:text/plain,not-a-video'
  ])
    expect(clipId(link)).toBeNull()
  expect(playerURL('a?autoplay=1')).toBeNull()
})

test('F188 | a company forbids external video on an existing presentation while its local slide still opens', async () => {
  const { offlineDeck } = await import('@/app/editor/handoff/deck')
  const video = '0123456789A'
  expect(playerURL(video, 'on')).toBeTruthy()
  for (const policy of ['off', 'OFF', 'invalid', '']) expect(playerURL(video, policy)).toBeNull()
  const deck = await offlineDeck(
    ['local'],
    async () => 'data:image/png;base64,YQ==',
    () => true
  )
  expect(deck).toContain('data:image/png;base64,YQ==')
  expect(deck).not.toContain('youtube')
})
