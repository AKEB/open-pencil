// Open the printed loopback URL from a simulator. No user document is served.
import { SceneGraph } from '@open-pencil/scene-graph'

import { previewLayout } from '@/app/editor/handoff/sandbox'

export function checkout(width, height) {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    layoutMode: 'VERTICAL',
    width: 320,
    height: 640,
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    paddingLeft: 18,
    paddingRight: 18
  })
  const card = graph.createNode('FRAME', frame.id, {
    layoutMode: 'VERTICAL',
    layoutAlignSelf: 'STRETCH',
    height: 140,
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    paddingLeft: 14,
    paddingRight: 14
  })
  const button = graph.createNode('RECTANGLE', card.id, { layoutAlignSelf: 'STRETCH', height: 44 })
  const { scene } = previewLayout(graph, frame.id, frame.id, width, { height })
  return [frame, card, button].map((node) => scene.getNode(node.id).width)
}
if (import.meta.main) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 29473,
    fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/result') {
        const { w, h, inner } = Object.fromEntries(url.searchParams)
        if (![w, h, inner].every((v) => /^\d{1,4}$/.test(v)))
          return new Response('invalid', { status: 400 })
        const sizes = checkout(+w, +h)
        const passed = sizes.join(',') === [+w, w - 36, w - 64].join(',') && +inner === sizes[2]
        console.warn(passed ? 'PASS' : 'FAIL', w, h, inner, sizes.join(','))
        return Response.json({ passed, sizes })
      }
      if (url.pathname !== '/') return new Response('', { status: 404 })
      return new Response(
        `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;padding:18px;font:18px system-ui}main{padding:14px;background:#eef2f7}button{width:100%;height:44px;background:#114ecc;color:white}</style><main>Checkout<button>Confirm</button></main><output></output><script>async function check(){const r=await fetch('/result?w='+innerWidth+'&h='+innerHeight+'&inner='+document.querySelector('button').offsetWidth);document.querySelector('output').textContent=JSON.stringify(await r.json())}check();addEventListener('resize',check)</script>`,
        { headers: { 'Content-Type': 'text/html' } }
      )
    }
  })
  console.warn(String(server.url))
}
