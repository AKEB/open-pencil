import { expect, test } from 'bun:test'
import { mkdtemp, writeFile, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { publishFace, fontService } from './fonts.mjs'

test('a team releases an approved face, withdraws access from a member and retires the version without exposing the license note', async () => {
  const root = await mkdtemp(join(tmpdir(), 'team-fonts-'))
  try {
    const file = new URL('../packages/core/assets/InterVariable.ttf', import.meta.url)
    const publish = (note) => publishFace(root, 'Проект', 'Regular', file, note)
    await expect(publish('')).rejects.toThrow()
    await expect(
      publishFace(root, 'Invalid', 'Regular', new URL(import.meta.url), 'ok')
    ).rejects.toThrow()
    const { id, key } = await publish('Internal use 124')
    await expect(publish('Other')).rejects.toThrow()
    const token = 'a'.repeat(48)
    const server = fontService(root, token)
    const path = id + '.ttf'
    const allow = (users) => writeFile(join(root, 'members.json'), JSON.stringify(users))
    const get = (user, resource = path, secret = token) =>
      server(
        new Request('https://private.test/team-fonts/' + resource, {
          headers: { 'x-team-user': user, 'x-team-key': secret }
        })
      )
    await allow(['designer', 'engineer'])
    const list = await (await get('designer', 'index.json')).json()
    expect(list).toEqual([{ family: 'Team · Проект', style: 'Regular', id }])
    expect((await get('guest', 'index.json')).status).toBe(404)
    expect((await get('designer', path, 'wrong')).status).toBe(404)
    const output = await get('engineer')
    expect(output.status).toBe(200)
    expect(output.headers.get('cache-control')).toContain('no-store')
    expect((await output.arrayBuffer()).byteLength).toBeGreaterThan(500000)
    await allow(['designer'])
    expect((await get('engineer')).status).toBe(404)
    expect((await get('designer')).status).toBe(200)
    await unlink(join(root, key + '.face'))
    expect((await get('designer')).status).toBe(404)
    expect(await (await get('designer', 'index.json')).json()).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
