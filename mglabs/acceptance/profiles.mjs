// Start the actual form entry points. Only temporary profiles are visible to the children.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

const startupMs = 15000,
  pollMs = 100
const root = await mkdtemp(join(tmpdir(), 'order-profiles-'))
const secrets = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
const children = []
async function start(mode, token) {
  const file = join(root, mode),
    settings = file + '.json',
    plan = file + '.plan'
  await writeFile(
    settings,
    JSON.stringify({ project: 'pilot', release: 'one', mode, enabled: true, acceptOrders: true })
  )
  await writeFile(plan, JSON.stringify({ title: 'Tea', fields: ['Type'], button: 'Buy' }))
  await writeFile(file, mode + ':' + token, { mode: 0o600 })
  const probe = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(null, { status: 503 })
  })
  const port = String(probe.port)
  await probe.stop(true)
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, '../forms.mjs'), settings, plan, file + '.db'],
    {
      env: {
        MGLABS_FORM_PORT: port,
        MGLABS_FORM_ENV: mode,
        ['MGLABS_' + mode.toUpperCase() + '_FORM_TOKEN_FILE']: file
      },
      stdout: 'pipe',
      stderr: 'pipe'
    }
  )
  const logs = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  children.push({ child, logs })
  const origin = 'http://127.0.0.1:' + port
  const request = (key, order = false) =>
    fetch(origin + (order ? '/orders/one' : ''), {
      headers: { authorization: 'Basic ' + encode('pilot:' + key), origin },
      method: order ? 'POST' : 'GET',
      body: order ? new URLSearchParams({ f0: 'Tea' }) : undefined
    })
  const end = Date.now() + startupMs
  while (Date.now() < end && child.exitCode === null) {
    const response = await request(token).catch(() => null)
    if (response) {
      assert.equal(response.status, 200)
      const html = await response.text()
      assert.ok(html.includes('Tea'))
      for (const key of secrets) assert.ok(!html.includes(key))
      return { request, file }
    }
    await Bun.sleep(pollMs)
  }
  throw new Error('Local form startup failed')
}
try {
  const preview = await start('preview', secrets[0])
  const live = await start('published', secrets[1])
  assert.equal((await preview.request(secrets[1])).status, 401)
  assert.equal((await live.request(secrets[0])).status, 401)
  assert.equal(await (await preview.request(secrets[0], true)).text(), 'Preview only')
  assert.equal(await (await live.request(secrets[1], true)).text(), 'Order accepted')
  await writeFile(live.file, 'published:' + secrets[2])
  assert.equal((await live.request(secrets[1], true)).status, 401)
  assert.equal((await live.request(secrets[2])).status, 200)
  await writeFile(live.file, 'preview:' + secrets[0])
  assert.equal((await live.request(secrets[0])).status, 503)
  assert.equal((await preview.request(secrets[0])).status, 200)
} finally {
  for (const { child } of children) child.kill()
  await Promise.all(children.map(({ child }) => child.exited))
  await rm(root, { recursive: true, force: true })
}
for (const { logs } of children) {
  const output = (await logs).join('')
  for (const key of secrets)
    assert.ok(!output.includes(key) && !output.includes(encode('pilot:' + key)))
}
process.stdout.write(
  'Verified independent preview and published servers, rotation, HTML and process logs\n'
)
