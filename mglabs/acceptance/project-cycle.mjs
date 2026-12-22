// One editable checkout through the Cloud API, an offline handoff and the order ledger.
import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

import { forms } from '../forms.mjs'

async function run(folder) {
  await initCodec()
  const graph = new SceneGraph()
  const screen = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Checkout',
    width: 360,
    height: 800
  })
  const price = graph.createNode('TEXT', screen.id, { name: 'Price', text: '129' })
  for (const value of [129, 149, 159]) {
    graph.updateNode(price.id, { text: String(value) })
    await writeFile(join(folder, value + '.fig'), await exportFigFile(graph))
  }
  const api = Bun.spawn(
    [
      process.execPath,
      'test',
      '--timeout',
      '90000',
      repoPath('packages/cloud/tests/integration/server/documents/pilot-cycle.test.ts')
    ],
    {
      env: { ...process.env, MGLABS_PROJECT_FIXTURE: folder },
      stderr: 'inherit',
      stdout: 'inherit'
    }
  )
  assert.equal(await api.exited, 0)
  const open = async (label) => {
    const g = await parseFigFile(await Bun.file(join(folder, label + '.fig')).arrayBuffer())
    const frame = g.getChildren(g.getPages()[0].id).find((x) => x.name === 'Checkout')
    assert.ok(frame)
    return g.getChildren(frame.id).find((n) => n.name === 'Price')?.text
  }
  const approved = await open('review')
  assert.equal(approved, '149')
  const origin = 'https://checkout.test',
    file = join(folder, 'orders.sqlite')
  const token = crypto.randomUUID(),
    headers = { origin, authorization: 'Basic ' + encode('pilot:' + token) }
  const start = () =>
    forms(
      file,
      () => ({
        config: {
          project: 'checkout',
          mode: 'published',
          release: 'r1',
          enabled: true,
          acceptOrders: true,
          payload: 'orders'
        },
        plan: { title: 'Checkout ' + approved, fields: ['Price'], button: 'Buy' }
      }),
      token,
      origin
    )
  let app = start()
  try {
    const html = await (await app.fetch(new Request(origin, { headers }))).text()
    assert.ok(html.includes('Checkout 149'))
    const submission = html.match(/name="submission" value="([^"]+)"/)?.[1]
    assert.ok(submission)
    const buy = (f0) =>
      app.fetch(
        new Request(origin + '/orders/r1', {
          method: 'POST',
          headers,
          body: new URLSearchParams({ submission, f0 })
        })
      )
    assert.equal((await buy(approved)).status, 200)
    app.close()
    app = start()
    assert.equal((await buy(approved)).status, 200)
    const restored = await open('restored')
    assert.equal(restored, '129')
    assert.equal((await buy(restored)).status, 409)
    const check = new Database(file, { readonly: true })
    try {
      assert.deepEqual(check.query('SELECT data FROM orders').all(), [{ data: '["149"]' }])
      assert.deepEqual(check.query('SELECT scope FROM payload_jobs').all(), [
        { scope: 'checkout/published/r1' }
      ])
    } finally {
      check.close()
    }
    process.stdout.write(
      JSON.stringify({
        approved,
        restored,
        orders: 1,
        jobs: 1,
        revoked: true,
        oldInvitationRejected: true
      }) + '\n'
    )
  } finally {
    app.close()
  }
}
const folder = await mkdtemp(join(tmpdir(), 'checkout-cycle-'))
try {
  await run(folder)
} finally {
  await rm(folder, { recursive: true, force: true })
}
