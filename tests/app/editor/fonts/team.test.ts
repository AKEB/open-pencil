import { test, expect } from 'bun:test'

import { teamFonts } from '@/app/editor/fonts/team'
test('156 | after a temporary outage the author sees the catalog and a later revocation without reopening the project', async () => {
  const original = globalThis.fetch
  const family = 'Team · Проект'
  const queue = [
    new Response(null, { status: 503 }),
    Response.json([{ family, style: 'Regular', id: 'a'.repeat(64) }]),
    Response.json([])
  ]
  try {
    const request = async () => queue.shift() ?? new Response(null, { status: 503 })
    globalThis.fetch = Object.assign(request, { preconnect: original.preconnect })
    expect(await teamFonts(true)).toEqual([])
    expect((await teamFonts(true)).map((x) => x.family)).toEqual([family])
    expect(await teamFonts(true)).toEqual([])
    expect(await teamFonts()).toEqual([])
  } finally {
    globalThis.fetch = original
  }
})

test('176 | the previous account cannot repopulate the list after sign-out', async () => {
  const original = globalThis.fetch
  const pending = Promise.withResolvers<Response>()
  let calls = 0
  try {
    const request = async () => (++calls === 1 ? pending.promise : Response.json([]))
    globalThis.fetch = Object.assign(request, { preconnect: original.preconnect })
    const first = teamFonts(true)
    expect(await teamFonts(true)).toEqual([])
    pending.resolve(
      Response.json([{ family: 'Team · Private', style: 'Regular', id: 'b'.repeat(64) }])
    )
    expect(await first).toEqual([])
    expect(await teamFonts()).toEqual([])
  } finally {
    globalThis.fetch = original
  }
})
