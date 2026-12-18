import type { PrototypeAction } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import type { EditorStore } from '@/app/editor/active-store'

import { executeLogic } from './logic'
import { descendants, rulesFor, sceneFor, scrollScene } from './playback'
import { screens } from './prototype'
import { png } from './versions'

export type Slide = {
  image: string
  left?: number
  right?: number
  up?: number
  down?: number
  outside?: boolean
  dim?: number
  links: {
    x: number
    y: number
    w: number
    h: number
    to: number
    key?: number
    timer?: number
    drag?: boolean
    overlay?: boolean
    swap?: boolean
    motion?: number
  }[]
}

/** Snapshot the reachable click graph only. No source data or labels cross the package boundary. */
export async function presentation(store: EditorStore, start: string, offline = false) {
  const g = store.graph,
    page = store.state.currentPageId,
    revision = store.state.sceneVersion
  const frames = screens(g, page)
  // Replay a short path on a private graph. Keep only the paths and rasters in memory.
  type Step = { source: string; actions: PrototypeAction[] }
  type State = {
    id: string
    path: Step[]
    scroll?: { id: string; offset: number; up: number; axis: 'x' | 'y' }
  }
  const queue: State[] = [{ id: start, path: [] }]
  const keys = new Map<string, number>()
  function replay(path: Step[]) {
    if (!path.length) return g
    const scene = sceneFor(g, page)
    for (const step of path) Array.from(executeLogic(scene, step.source, step.actions, () => {}))
    return scene
  }
  function key(id: string, scene: typeof g) {
    return JSON.stringify([
      id,
      scene.getNode(page)?.variableModes,
      Array.from(scene.variables, ([k, v]) => [k, v.valuesByMode])
    ])
  }
  keys.set(key(start, g), 0)
  const slides: Slide[] = []
  const names: string[] = []
  // Finite navigation is bounded by artifact size. Dynamic loops need their own budget.
  let generatedStates = 0,
    encodedBytes = 0
  const frameIds = new Set(frames.map((f) => f.id))
  let skipped = 0
  for (const state of queue) {
    const { id, path } = state
    const scene = state.scroll ? sceneFor(replay(path), page) : replay(path)
    if (state.scroll)
      scrollScene(scene, scene.getNode(state.scroll.id)!, state.scroll.offset, 0, state.scroll.axis)
    const frame = scene.getNode(id)
    if (!frame || !frameIds.has(id)) throw Error()
    const root = getAxisAlignedWorldBounds(frame, scene)
    const links: Slide['links'] = []
    const nodes = descendants(scene, frame)
    for (const node of nodes) {
      const rules = rulesFor(scene, node)
      for (const rule of rules) {
        skipped++
        const drag = rule.trigger === 'DRAG'
        const timer = rule.trigger === 'AFTER_TIMEOUT'
        const keyboard = rule.trigger === 'ON_KEY_DOWN'
        if (rule.trigger !== 'ON_CLICK' && !(offline && (drag || timer || keyboard))) continue
        const actions = rule.actions
        if (!actions?.length) continue
        const b = getAxisAlignedWorldBounds(node, scene)
        const clamp = (n: number) => Math.min(100, Math.max(0, n))
        const x = clamp(((b.x - root.x) * 100) / root.width),
          y = clamp(((b.y - root.y) * 100) / root.height)
        const w = clamp(((b.x + b.width - root.x) * 100) / root.width) - x,
          h = clamp(((b.y + b.height - root.y) * 100) / root.height) - y
        if (!w || !h) continue
        let to = -1
        let extra: Partial<Slide['links'][number]> = {}
        if (offline) {
          let parent = scene.getNode(node.parentId ?? '')
          let clipped = false
          while (parent && parent.id !== frame.id) {
            if (parent.clipsContent) {
              const r = getAxisAlignedWorldBounds(parent, scene)
              if (
                b.x + b.width <= r.x ||
                b.y + b.height <= r.y ||
                b.x >= r.x + r.width ||
                b.y >= r.y + r.height
              ) {
                clipped = true
                break
              }
            }
            parent = scene.getNode(parent.parentId ?? '')
          }
          if (clipped) continue
        }
        try {
          const mutates = actions.some((a) => a.kind === 'CONDITIONAL' || a.kind.startsWith('SET_'))
          const next = mutates ? sceneFor(scene, page) : scene
          let dirty = false
          const moves = [
            ...executeLogic(next, node.id, actions, () => {
              dirty = true
            })
          ]
          if (moves.length > 1) continue
          const move = moves[0]
          const overlay = offline && (move?.kind === 'OVERLAY' || move?.kind === 'SWAP')
          if (offline && move)
            extra = {
              overlay,
              swap: move.kind === 'SWAP',
              motion:
                move.motion === 'INSTANT_TRANSITION'
                  ? 0
                  : Math.max(0, Math.min(2000, move.duration ?? 0))
            }
          if (move?.kind === 'BACK' || (offline && move?.kind === 'CLOSE')) {
            if (dirty) continue
          } else {
            if (move && !overlay && move.kind !== 'NAVIGATE') continue
            const target = move ? move.target : id
            if (!target || !frameIds.has(target)) continue
            const hash = key(target, next)
            to = keys.get(hash) ?? queue.length
            if (to === queue.length) {
              if (!offline && to >= 100) continue
              if (offline && dirty && ++generatedStates > 80) continue
              keys.set(hash, to)
              queue.push({
                id: target,
                path: dirty ? [...path, { source: node.id, actions }] : path
              })
            }
          }
        } catch {
          continue
        }
        links.push({
          x,
          y,
          w,
          h,
          to,
          ...extra,
          ...(drag ? { drag: true } : {}),
          ...(keyboard ? { key: rule.key ?? 13 } : {}),
          ...(timer ? { timer: Math.min(600000, Math.max(100, rule.delay ?? 800)) } : {})
        })
        skipped--
      }
    }
    const bytes = await store.renderExportImage(
      [id],
      Math.min(2, 1440 / Math.max(root.width, root.height)),
      'PNG',
      page,
      { useAbsoluteBounds: true, scene }
    )
    if (!bytes) throw Error()
    const slide: Slide = { image: await png(bytes), links }
    if (offline) {
      slide.outside = frame.prototypeOverlay?.outside ?? false
      slide.dim = frame.prototypeOverlay?.dim ?? 0.4
      if (state.scroll?.axis === 'x') slide.left = state.scroll.up
      else slide.up = state.scroll?.up
      for (const axis of ['x', 'y'] as const) {
        if (state.scroll && state.scroll.axis !== axis) continue
        const size = axis === 'x' ? 'width' : 'height'
        for (const n of nodes) {
          if (state.scroll && n.id !== state.scroll.id) continue
          if (n !== frame && !(n.type === 'FRAME' && n.clipsContent)) continue
          const more = scene
            .getChildren(n.id)
            .reduce(
              (v, c) =>
                c.visible && !c.prototypeFixed ? Math.max(v, c[axis] + c[size] - n[size]) : v,
              0
            )
          if (more < 1) continue
          if (++generatedStates > 80) {
            skipped++
            break
          }
          const offset = (state.scroll?.offset ?? 0) + Math.min(more, Math.max(1, n[size] * 0.85))
          slide[axis === 'x' ? 'right' : 'down'] = queue.length
          queue.push({ id, path, scroll: { axis, id: n.id, offset, up: slides.length } })
          break
        }
      }
    }
    encodedBytes += slide.image.length
    if (offline && encodedBytes > 96 * 1024 * 1024) throw Error('Presentation too large')
    slides.push(slide)
    if (
      revision !== store.state.sceneVersion ||
      page !== store.state.currentPageId ||
      store.graph !== g
    )
      throw Error()
    names.push(frame.name)
  }
  return { slides, names, skipped }
}

export function offlineHtml(slides: Slide[]) {
  // Construct only raster images and numeric hit areas. No layer text, URLs or custom scripts.
  const body = slides
    .map((slide, index) => {
      if (!/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(slide.image)) throw Error()
      const buttons = slide.links
        .map((l) => {
          if (
            !Number.isInteger(l.to) ||
            l.to < -1 ||
            l.to >= slides.length ||
            ![l.motion ?? 0, l.x, l.y, l.w, l.h].every(Number.isFinite)
          )
            throw Error()
          const event =
            l.timer !== undefined
              ? ' hidden data-delay="' + Number(l.timer) + '"'
              : l.key !== undefined
                ? ' hidden data-key="' + Number(l.key) + '"'
                : ''
          return `<button${event} aria-label="${l.to < 0 ? 'Back' : 'Screen ' + (l.to + 1)}" data-drag="${l.drag ? 1 : 0}" data-to="${l.to}" data-layer="${l.overlay ? (l.swap ? 2 : 1) : 0}" data-motion="${Number(l.motion ?? 0)}" style="left:${l.x}%;top:${l.y}%;width:${l.w}%;height:${l.h}%"></button>`
        })
        .join('')
      return `<main data-left="${Number(slide.left ?? -1)}" data-right="${Number(slide.right ?? -1)}" data-up="${Number(slide.up ?? -1)}" data-down="${Number(slide.down ?? -1)}" data-outside="${slide.outside ? 1 : 0}" data-dim="${Number(slide.dim ?? 0.4)}" ${index ? 'hidden' : ''}><img alt="Screen ${index + 1}" src="${slide.image}">${buttons}</main>`
    })
    .join('')
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Prototype</title><style>body{margin:0;display:grid;place-items:center;background:#202124;min-height:100vh}main{position:relative;grid-area:1/1}main.modal{box-shadow:0 0 0 200vmax rgba(0,0,0,var(--dim));z-index:1}main[inert]{pointer-events:none}#restart{z-index:50}img{display:block;max-width:100vw;max-height:100vh}button{position:absolute;background:transparent;border:0;cursor:pointer;padding:0}button[data-drag="1"]{touch-action:none;cursor:grab}button:hover,button:focus-visible{background:#0088ff30}#restart{position:fixed;right:8px;top:8px;background:#222;color:white;padding:6px;border-radius:6px}</style>${body}<button id="restart">Restart</button><script>
const slides=[...document.querySelectorAll('main')],stack=[];let active=[0],lastWheel=-Infinity;
let timeout,autoSteps=0
function show(next,ms=0){
 clearTimeout(timeout)
 const timer=slides[next.at(-1)].querySelector('[data-delay]')
 if(timer&&autoSteps<100)timeout=setTimeout(()=>{autoSteps++;timer.click()},Number(timer.dataset.delay))
  active=next;
  slides.forEach((s,i)=>{
    const depth=active.indexOf(i);
    s.hidden=depth<0;
    s.inert=depth!==active.length-1;
    s.classList.toggle('modal',depth>0);
    s.style.zIndex=String(depth);
    s.style.setProperty('--dim',s.dataset.dim)
  });
  if(ms>0&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
    slides[active.at(-1)].animate([{opacity:0},{opacity:1}],{duration:ms})
}
function back(){show(active.length>1?active.slice(0,-1):stack.pop()??[0])}
function scrollPage(d,horizontal=false){
  const to=Number(slides[active.at(-1)].dataset[horizontal?(d>0?'right':'left'):(d>0?'down':'up')])
  if(slides[to])show([...active.slice(0,-1),to])
}
let gesture
document.addEventListener('pointerdown',e=>{
 if(e.isPrimary&&e.button===0&&e.target.dataset.drag==='1'){
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,button:e.target}
  e.target.setPointerCapture(e.pointerId)
 }
})
function resetDrag(){
 if(gesture)gesture.button.closest('main').style.translate=''
 gesture=null
}
document.addEventListener('pointermove',e=>{
 if(!gesture||gesture.id!==e.pointerId||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 gesture.button.closest('main').style.translate=(e.clientX-gesture.x)+'px '+(e.clientY-gesture.y)+'px'
})
document.addEventListener('pointercancel',resetDrag)
document.addEventListener('pointerup',e=>{
 if(!gesture||gesture.id!==e.pointerId)return
 const {x,y,button}=gesture;resetDrag()
 if(Math.hypot(e.clientX-x,e.clientY-y)>=14&&!button.closest('main').hidden)button.click()
})
document.addEventListener('click',e=>{
 if(e.target.dataset.drag==='1'&&e.detail>0)return
 if(e.target.id==='restart'){autoSteps=0;stack.length=0;show([0]);return}
 if(!e.target.matches('button')){
  const top=slides[active.at(-1)]
  if(active.length>1&&!top.contains(e.target)&&top.dataset.outside==='1')back()
  return
 }
 const {to,layer,motion}=e.target.dataset,target=Number(to)
 if(target<0){back();return}
 if(Number(layer)){
  if(active.includes(target)||active.length>=13)return
  show([...(layer==='2'&&active.length>1?active.slice(0,-1):active),target],Number(motion))
 }else{
  stack.push([active[0]]);if(stack.length>Math.max(200,slides.length))stack.shift()
  show([target],Number(motion))
 }
})
document.addEventListener('wheel',e=>{if((e.deltaX||e.deltaY)&&performance.now()-lastWheel>160){const horizontal=e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY);scrollPage(horizontal?(e.deltaX||e.deltaY):e.deltaY,horizontal);lastWheel=performance.now()}})
document.addEventListener('keydown',e=>{if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return
 const match=[...slides[active.at(-1)].querySelectorAll('[data-key]')].find(el=>Number(el.dataset.key)===e.keyCode)
 if(match){e.preventDefault();match.click();return}
 if(e.key==='ArrowRight')scrollPage(1,true)
 if(e.key==='ArrowLeft')scrollPage(-1,true)
 if(e.key==='Escape')back();if(e.key==='PageDown')scrollPage(1);if(e.key==='PageUp')scrollPage(-1)})
show([0])
</script>`
}
