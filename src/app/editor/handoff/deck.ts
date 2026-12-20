import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { slideRows, slideSettings } from '@open-pencil/scene-graph/slides'

export function audience(graph: SceneGraph, page: string) {
  return slideRows(graph, page)
    .flat()
    .filter((slide) => {
      const row = slide.parentId && graph.getNode(slide.parentId)
      const grid = row && row.parentId && graph.getNode(row.parentId)
      return (
        row &&
        grid &&
        row.visible &&
        grid.visible &&
        !row.internalOnly &&
        !grid.internalOnly &&
        slide.visible &&
        !slide.internalOnly &&
        !slide.slide?.skipped
      )
    })
    .map((s) => s.id)
}
export function changeNotes(node: SceneNode, base: string, notes: string) {
  const current = slideSettings(node)
  if (node.locked || !current || base !== current.notes || notes.length > 2000)
    throw new Error('Slide changed')
  return { ...current, notes }
}

export async function offlineDeck(
  ids: string[],
  render: (id: string) => Promise<string>,
  current: () => boolean,
  ru = false
) {
  if (ids.length === 0 || ids.length > 200) throw new Error('Expected 1–200 slides')
  const parts: string[] = []
  let size = 0
  for (const id of ids) {
    if (!current()) throw new Error('Slides changed')
    const data = await render(id)
    size += data.length
    if (
      !current() ||
      size > 64 * 1024 * 1024 ||
      !/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(data)
    )
      throw new Error('Invalid or stale slide')
    parts.push(
      '<img ' +
        (parts.length ? 'hidden ' : '') +
        'alt="' +
        (parts.length + 1) +
        '" src="' +
        data +
        '">'
    )
  }
  return `<!doctype html><html lang="${ru ? 'ru' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline';script-src 'unsafe-inline';base-uri 'none';form-action 'none'"><title>${ru ? 'Презентация' : 'Presentation'}</title><style>body{background:#111;color:white;margin:0;text-align:center;font:16px system-ui}img{width:100%;height:calc(100dvh - 70px);object-fit:contain}button{font:inherit;margin:10px;padding:8px 12px}</style><main>${parts.join('')}</main><nav><button>${ru ? 'Назад' : 'Previous'}</button><output></output><button>${ru ? 'Далее' : 'Next'}</button></nav><script>
const slides=document.images,[back,next]=document.querySelectorAll('button')
let i=0
function show(n){
 if(!slides[n])return
 slides[i].hidden=true
 i=n
 slides[i].hidden=false
 back.disabled=!i
 next.disabled=i===slides.length-1
 document.querySelector('output').textContent=(i+1)+' / '+slides.length
}
back.onclick=()=>show(i-1)
next.onclick=()=>show(i+1)
onkeydown=e=>{if(e.key==='ArrowLeft')show(i-1);if(e.key==='ArrowRight')show(i+1);if(e.key==='Home')show(0);if(e.key==='End')show(slides.length-1)}
show(0)
</script></html>`
}

/** Find one contiguous edited block per speaker. Ambiguous changes require manual review. */
export function mergeNotes(base: string, mine: string, remote: string) {
  if ([base, mine, remote].some((s) => s.length > 2000)) return null
  if (mine === base || mine === remote) return remote
  if (remote === base) return mine
  const original = base.split('\n')
  const edit = (value: string) => {
    const lines = value.split('\n')
    let from = 0
    while (from < Math.min(lines.length, original.length) && lines[from] === original[from]) from++
    let end = original.length,
      last = lines.length
    while (end > from && last > from && lines[last - 1] === original[end - 1]) {
      end--
      last--
    }
    return { from, end, replacement: lines.slice(from, last) }
  }
  const a = edit(mine),
    b = edit(remote)
  const [first, last] = a.from <= b.from ? [a, b] : [b, a]
  if (first.end > last.from || first.from === last.from) return null
  const combined = original
    .slice(0, first.from)
    .concat(
      first.replacement,
      original.slice(first.end, last.from),
      last.replacement,
      original.slice(last.end)
    )
    .join('\n')
  return combined.length <= 2000 ? combined : null
}
