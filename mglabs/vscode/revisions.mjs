import { open } from 'node:fs/promises'

import * as v from 'valibot'

// Bound each individual catalogue or asset request on slow networks.
const requestTimeoutMs = 20000
const number = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999999999))
const versions = v.object({ versions: v.array(number) })
const components = v.object({
  items: v.pipe(
    v.array(
      v.object({
        id: v.string(),
        parents: v.array(v.string()),
        name: v.string(),
        path: v.string(),
        type: v.string(),
        width: v.number(),
        height: v.number(),
        assets: v.array(number)
      })
    ),
    v.maxLength(2000)
  )
})
export function endpoint(address) {
  const url = new URL(address)
  const local = ['127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === 'http:'
  if (
    (url.protocol !== 'https:' && !local) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/api\/v1\/designs\/[a-z0-9-]{1,64}\/?$/.test(url.pathname)
  )
    throw new Error('Expected a published design URL')
  return url.origin + url.pathname.replace(/\/$/, '') + '/versions'
}
async function limited(response, max) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > max) throw new Error('Response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export function publishedDesign(address, token) {
  const base = endpoint(address)
  if (!/^[\w-]{32,128}$/.test(token)) throw new Error('Invalid access key')
  async function get(path, expected) {
    const result = await fetch(base + path, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(requestTimeoutMs),
      headers: { Authorization: 'Bearer ' + token, ...(expected && { 'If-Match': expected }) }
    })
    if (result.status === 412) throw new Error('Design changed')
    if (!result.ok) throw new Error('Access denied')
    const etag = result.headers.get('etag')
    if (!etag || (expected && expected !== etag)) throw new Error('Design changed')
    return result
  }
  const json = async (res, schema) =>
    v.parse(
      v.pipe(v.string(), v.parseJson(), schema),
      (await limited(res, 8388608)).toString('utf8')
    )
  return {
    async versions() {
      return (await json(await get(''), versions)).versions.sort((a, b) => b - a)
    },
    async nodes(version) {
      const res = await get('/' + v.parse(number, version) + '/components')
      return (await json(res, components)).items.map((node) => ({
        ...node,
        version,
        etag: res.headers.get('etag')
      }))
    },
    async asset(node, fill = node.assets[0]) {
      if (!node.assets.includes(fill) || !node.etag) throw new Error('Choose an asset')
      const path =
        '/' +
        v.parse(number, node.version) +
        '/components?' +
        new URLSearchParams({ layer: node.id, fill: String(fill) })
      const res = await get(path, node.etag)
      const mime = res.headers.get('content-type')
      if (!['image/png', 'image/jpeg'].includes(mime)) throw new Error('Invalid asset')
      const bytes = await limited(res, 16777216)
      return { bytes: new Uint8Array(bytes), ext: mime === 'image/png' ? 'png' : 'jpg' }
    }
  }
}
async function browse(vscode) {
  const { window, workspace } = vscode
  if (!workspace.isTrusted) return
  const address = await window.showInputBox({
    prompt: 'Published design URL',
    placeHolder: 'https://design.example.org/api/v1/designs/store',
    ignoreFocusOut: true
  })
  if (!address) return
  const url = endpoint(address)
  const key = await window.showInputBox({
    prompt: 'Read key for ' + new URL(url).origin,
    password: true,
    ignoreFocusOut: true
  })
  if (!key || !workspace.isTrusted) return
  const client = publishedDesign(address, key)
  const selected = await window.showQuickPick(
    (await client.versions()).map((version) => ({ version, label: 'Revision ' + version })),
    { placeHolder: 'Choose a published revision' }
  )
  if (!selected) return
  const nodes = await client.nodes(selected.version)
  const choice = await window.showQuickPick(
    nodes.map((node) => ({ node, label: node.name, description: node.type, detail: node.path })),
    { matchOnDetail: true, placeHolder: 'Find component or image' }
  )
  if (!choice) return
  const node = choice.node
  const assets = nodes
    .filter((n) => n.id === node.id || n.parents.includes(node.id))
    .flatMap((n) =>
      n.assets.map((fill) => ({ label: n.path, description: 'Fill ' + (fill + 1), node: n, fill }))
    )
  const doc = await workspace.openTextDocument({
    language: 'plaintext',
    content: [
      'Revision ' + selected.version,
      node.path,
      node.type + ' ' + node.id,
      node.width + ' × ' + node.height,
      ...assets.map((a) => a.label)
    ].join('\n')
  })
  await window.showTextDocument(doc)
  if (!assets.length) return
  const asset = await window.showQuickPick(assets, {
    placeHolder: 'Download an original image or press Esc'
  })
  if (!asset) return
  const file = await window.showSaveDialog({
    filters: { Image: ['png', 'jpg', 'jpeg'] },
    title: 'Save original image as a new file'
  })
  if (!file || file.scheme !== 'file' || !workspace.isTrusted) return
  const { bytes, ext } = await client.asset(asset.node, asset.fill)
  if (
    !file.fsPath.toLowerCase().endsWith('.' + ext) &&
    !(ext === 'jpg' && /\.jpeg$/i.test(file.fsPath))
  )
    throw new Error('Extension mismatch')
  const handle = await open(file.fsPath, 'wx', 0o600)
  try {
    await handle.writeFile(bytes)
  } finally {
    await handle.close()
  }
}
export function registerRevisions(context, vscode) {
  context.subscriptions.push(
    vscode.commands.registerCommand('mglabs.browseDesign', async () => {
      try {
        await browse(vscode)
      } catch {
        await vscode.window.showErrorMessage(
          'Cannot open this revision or save the asset. Check access and choose a new PNG or JPEG filename.'
        )
      }
    })
  )
}
