import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { toUint8Array } from 'js-base64'

import { BLACK } from '@open-pencil/core/constants'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'

import { designAPI } from './design-api.mjs'
import { publishedDesign, registerRevisions } from './vscode/revisions.mjs'

test('an engineer chooses release 7 instead of latest, locates its button and takes its original PNG. Replaced releases and retired credentials cannot download again', async () => {
  await initCodec()
  const dir = await mkdtemp(join(tmpdir(), 'approved-'))
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(null, { status: 503 })
  })
  try {
    let key = crypto.randomUUID()
    const origin = server.url.origin
    server.reload({ fetch: designAPI(dir, 'shop', origin, () => key) })
    const graph = new SceneGraph()
    const parent = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: 'Pay now',
      width: 121
    })
    const bytes = toUint8Array(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
    )
    const imageHash = computeImageHash(bytes)
    graph.images.set(imageHash, bytes)
    const fill = {
      type: 'IMAGE',
      color: BLACK,
      imageHash,
      opacity: 1,
      visible: true,
      imageScaleMode: 'FILL'
    }
    graph.createNode('RECTANGLE', parent.id, { name: 'Brand', fills: [fill] })
    graph.createNode('RECTANGLE', parent.id, { name: 'Hidden', visible: false, fills: [fill] })
    const publish = async (n) => writeFile(join(dir, n + '.fig'), await exportFigFile(graph))
    await publish(7)
    graph.updateNode(parent.id, { name: 'Checkout', width: 182 })
    await publish(9)
    const client = publishedDesign(origin + '/api/v1/designs/shop', key)
    expect(await client.versions()).toEqual([9, 7])
    const nodes = await client.nodes(7)
    const component = nodes.find((n) => n.name === 'Pay now')
    expect(component.width).toBe(121)
    const photo = nodes.find((n) => n.name === 'Brand')
    expect(photo.path).toContain('Pay now')
    expect(nodes.some((n) => n.name === 'Hidden')).toBe(false)
    expect((await client.asset(photo)).bytes).toEqual(bytes)
    const destination = join(dir, 'brand.png')
    const errors = [],
      docs = []
    let callback
    const vscode = {
      window: {
        showInputBox: ({ password }) => (password ? key : origin + '/api/v1/designs/shop'),
        showQuickPick: (items) =>
          items.find((item) => item.version === 7 || item.label === 'Pay now') ?? items[0],
        showTextDocument: (doc) => docs.push(doc.content),
        showSaveDialog: () => ({ scheme: 'file', fsPath: destination }),
        showErrorMessage: (message) => errors.push(message)
      },
      commands: {
        registerCommand: (name, fn) => {
          expect(name).toBe('mglabs.browseDesign')
          callback = fn
        }
      },
      workspace: { isTrusted: false, openTextDocument: (doc) => doc }
    }
    registerRevisions({ subscriptions: [] }, vscode)
    await callback()
    expect(docs).toHaveLength(0)
    vscode.workspace.isTrusted = true
    await callback()
    expect(errors).toEqual([])
    expect(docs[0]).toContain('Revision 7')
    expect(docs[0]).toContain('Pay now')
    expect((await readFile(destination)).equals(bytes)).toBe(true)
    await callback()
    expect(errors).toHaveLength(1)
    await publish(7)
    await expect(client.asset(photo)).rejects.toThrow('changed')
    const next = (await client.nodes(9)).find((n) => n.name === 'Brand')
    key = crypto.randomUUID()
    await expect(client.asset(next)).rejects.toThrow('denied')
    await expect(client.nodes(9)).rejects.toThrow('denied')
  } finally {
    await server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})
