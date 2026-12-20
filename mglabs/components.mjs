import { imageHeader } from '@open-pencil/scene-graph/images'

function rasterFills(graph, node, wanted, index, etag, headers) {
  const assets = []
  for (const [i, fill] of node.fills.entries()) {
    if (!fill.visible || !fill.opacity || fill.type !== 'IMAGE' || !fill.imageHash) continue
    const bytes = graph.images.get(fill.imageHash)
    if (!bytes || bytes.length > 16777216) continue
    const mime = imageHeader(bytes)?.type
    if (mime !== 'image/png' && mime !== 'image/jpeg') continue
    if (node.id === wanted && String(i) === index)
      return new Response(bytes, { headers: { ...headers, 'Content-Type': mime, ETag: etag } })
    assets.push(i)
  }
  return assets
}
const types = new Set(['COMPONENT', 'INSTANCE', 'COMPONENT_SET'])
// Only visible raster fills that belong to a published layer can be addressed.
export function componentList(graph, query, etag, headers) {
  const wanted = query.get('layer')
  const index = query.get('fill')
  const items = []
  const stack = graph
    .getPages()
    .reverse()
    .map((node) => ({ node, path: '', parents: [] }))
  const seen = new Set()
  while (stack.length) {
    const { node, path, parents } = stack.pop()
    if (seen.has(node.id) || seen.size >= 50000) throw new Error('Invalid tree')
    seen.add(node.id)
    if (!node.visible || node.opacity === 0) continue
    const name = (path ? path + ' / ' : '') + node.name
    const assets = rasterFills(graph, node, wanted, index, etag, headers)
    if (assets instanceof Response) return assets
    if (!wanted && (assets.length || types.has(node.type))) {
      if (items.length >= 2000) throw new Error('Too many components')
      items.push({
        id: node.id,
        parents,
        name: node.name.slice(0, 160),
        path: name.slice(-512),
        type: node.type,
        width: node.width,
        height: node.height,
        assets
      })
    }
    for (const id of node.childIds.toReversed()) {
      const child = graph.getNode(id)
      if (child)
        stack.push({
          node: child,
          path: name.slice(-512),
          parents: [...parents, node.id].slice(-128)
        })
    }
  }
  if (wanted || index !== null) return new Response(null, { status: 404, headers })
  return Response.json({ items }, { headers: { ...headers, ETag: etag } })
}
