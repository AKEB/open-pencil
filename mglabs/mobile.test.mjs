import { test, expect } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { studio } from './mobile.mjs'

test('two publishers cannot sign for each other, a restored plan keeps current protection and audit history after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-check-'))
  try {
    const file = join(dir, 'project.json')
    const read = () => JSON.parse(readFileSync(file, 'utf8'))
    const plan = { title: 'Old', fields: ['Name'], button: 'Apply' }
    const settings = {
      mode: 'published',
      project: 'app',
      release: 'first',
      publishedAt: 100,
      enabled: true,
      acceptOrders: true
    }
    writeFileSync(file, JSON.stringify({ plan, config: settings }))
    const origin = 'https://author.invalid',
      lee = crypto.randomUUID(),
      pat = crypto.randomUUID()
    let roster = JSON.stringify({ lee, pat })
    const start = () => studio(file, origin, () => roster)
    let serve = start()
    const send = (user, route = '/', data = undefined) =>
      serve(
        new Request(origin + route, {
          headers: {
            authorization: 'Basic ' + encode(user + ':' + (user === 'pat' ? pat : lee)),
            origin
          },
          method: data ? 'POST' : 'GET',
          body: data ? new URLSearchParams(data) : undefined
        })
      )
    const token = async (res, key) => {
      expect(res.status).toBe(200)
      const found = (await res.text()).match(new RegExp('name="' + key + '" value="([^"]+)"'))
      expect(found).toBeTruthy()
      return found[1]
    }
    const version = await token(await send('lee'), 'version')
    const mockModel = async (instruction) => {
      expect(instruction).toBe('Reserve a room')
      return { ...plan, title: 'Reservation', fields: ['Visitor', 'Date'] }
    }
    serve = studio(file, origin, () => roster, mockModel)
    const draft = await send('lee', '/generate', { version, prompt: 'Reserve a room' })
    expect(draft.status).toBe(200)
    const html = await draft.text()
    expect(html).toContain('viewport')
    expect(html).toContain('Reservation')
    expect(html).toContain('Visitor')
    expect(read().plan.title).toBe('Old')
    const revision = await token(
      await send('lee', '/review', { version, plan: JSON.stringify({ ...plan, title: 'New' }) }),
      'revision'
    )
    expect((await send('pat', '/publish', { version, revision })).status).toBe(409)
    expect(read().plan.title).toBe('Old')
    expect((await send('lee', '/publish', { version, revision })).status).toBe(200)
    expect(read().plan.title).toBe('New')
    expect((await send('lee', '/publish', { version, revision })).status).toBe(409)
    roster = JSON.stringify({ pat })
    serve = start()
    expect((await send('lee', '/history')).status).toBe(401)
    const log = await (await send('pat', '/history')).text()
    expect(log).toContain('lee')
    expect(log).not.toContain(lee)
    expect(log).not.toContain(pat)
    const config = { ...read().config, acceptOrders: false }
    writeFileSync(file, JSON.stringify({ ...read(), config }))
    const next = await token(await send('pat'), 'version')
    const rollback = await token(
      await send('pat', '/restore', { version: next, previous: 'first' }),
      'revision'
    )
    expect(read().plan.title).toBe('New')
    expect((await send('pat', '/publish', { version: next, revision: rollback })).status).toBe(200)
    expect(read().plan.title).toBe('Old')
    expect(read().config.acceptOrders).toBeFalse()
    expect(read().config.publishedAt).toBe(100)
    expect(read().history.map((e) => e.author)).toEqual(['pat', 'lee'])
    expect(read().history[0].restored).toBe('first')
    expect(JSON.stringify(read())).not.toContain(pat)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
