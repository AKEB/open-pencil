import { videoFilter } from './branches'
import { captions } from './captions'
import type { FormRegion } from './fields'
import type { Slide } from './presentation'

export function browserMedia(slides: Slide[]) {
  const player = document.createElement('video')
  return unsupportedMedia(slides, (type) => !!player.canPlayType(type))
}
export function unsupportedMedia(slides: Slide[], supports: (type: string) => boolean) {
  const types = new Set<string>()
  for (const slide of slides) {
    if (!slide.media) continue
    const mime = slide.media.data.slice(5).split(';', 1)[0]
    if (!supports(mime)) types.add(mime)
  }
  return [...types]
}
function player(media: Slide['media'], count: number) {
  if (!media) return ''
  const { data, cue, to } = media
  if (
    !/^data:(?:video\/(?:mp4|webm)|audio\/(?:mpeg|ogg|wav));base64,[a-zA-Z0-9+/]+=*$/.test(data) ||
    data.length > 1500000 ||
    !Number.isFinite(cue) ||
    cue < 0 ||
    (to !== undefined && (!Number.isInteger(to) || to < 0 || to >= count))
  )
    throw new Error('Invalid media')
  const track = captions(media.captions)
  return `<video ${media.loop && to === undefined ? 'loop ' : ''}controls playsinline preload="metadata" data-next="${to ?? -1}" data-cue="${cue}" style="position:absolute;bottom:0;left:0;width:100%;max-height:100%;filter:${videoFilter(media.levels)}" src="${data}">${track ? '<track default kind="captions" src="' + track + '">' : ''}</video><span hidden role="alert">Cannot play this media</span>`
}

function renderTable(rows: string[][], position: string, slot = 0, cards = false) {
  if (!Number.isInteger(slot) || slot < 0 || slot + rows[0].length > 33)
    throw new Error('Invalid table slot')
  function cell(text: string) {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  }
  const headers = rows[0].map((s) => '<th>' + cell(s) + '</th>').join('')
  const body = rows
    .slice(1)
    .map((row) => '<tr>' + row.map((s) => '<td>' + cell(s) + '</td>').join('') + '</tr>')
    .join('')
  return (
    '<section class="' +
    (cards ? 'record-cards' : '') +
    '" data-records="' +
    slot +
    '" style="position:absolute;overflow:auto;background:white;color:black;' +
    position +
    '"><input type="search" aria-label="Filter" placeholder="⌕" autocomplete="off" maxlength="100"><table><thead><tr>' +
    headers +
    '</tr></thead><tbody>' +
    body +
    '</tbody></table></section>'
  )
}
function textInputs(fields: FormRegion[] = []) {
  return fields
    .map(({ x, y, w, h, slot, rows, cards }, i) => {
      if (![x, y, w, h].every((n) => Number.isFinite(n) && n >= 0 && n <= 100))
        throw new Error('Invalid input region')
      if (rows)
        return renderTable(rows, `left:${x}%;top:${y}%;width:${w}%;height:${h}%`, slot, cards)
      if (slot !== undefined && (!Number.isInteger(slot) || slot < 1 || slot > 32))
        throw new Error('Invalid input slot')
      return `<input ${slot === undefined ? '' : 'data-slot="' + slot + '" '}aria-label="Demo ${i + 1}" maxlength="128" autocomplete="off" spellcheck="false" style="position:absolute;box-sizing:border-box;background:transparent;left:${x}%;top:${y}%;width:${w}%;height:${h}%">`
    })
    .join('')
}
function eventData(l: Slide['links'][number]) {
  if (l.pointer === 'enter' || l.pointer === 'leave' || l.pointer === 'press')
    return ' hidden data-pointer="' + l.pointer + '"'
  let event = ''
  if (l.timer !== undefined) event = ' hidden data-delay="' + Number(l.timer) + '"'
  else if (l.key !== undefined) event = ' hidden data-key="' + Number(l.key) + '"'
  else if (l.controller !== undefined) {
    if (!Number.isInteger(l.controller) || l.controller < 0 || l.controller > 16)
      throw new Error('Invalid controller button')
    event = ' hidden data-controller="' + l.controller + '"'
  }
  return event
}
export function offlineHTML(slides: Slide[]) {
  // Construct only raster images and numeric hit areas. No layer text, URLs or custom scripts.
  const body = slides
    .map((slide, index) => {
      if (!/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(slide.image))
        throw new Error('Unable to complete presentation operation')
      const buttons = slide.links
        .map((l) => {
          if (
            !Number.isInteger(l.to) ||
            l.to < -1 ||
            l.to >= slides.length ||
            ![l.motion ?? 0, l.x, l.y, l.w, l.h].every(Number.isFinite)
          )
            throw new Error('Unable to complete presentation operation')
          if (
            l.curve !== undefined &&
            (l.curve.length > 3000 ||
              !/^(?:ease-in-out|ease-in|ease-out|linear|(?:linear|cubic-bezier)\([-+0-9.,eE]+\))$/.test(
                l.curve
              ))
          )
            throw new Error('Invalid transition')
          const event = eventData(l)
          const from = ['LEFT', 'RIGHT', 'TOP', 'BOTTOM'].find((edge) => edge === l.from) ?? ''
          return `<button data-push="${l.push ? 1 : 0}" data-from="${from}"${event} data-release="${l.release ? 1 : 0}" data-curve="${l.curve ?? 'linear'}"  aria-label="${l.to < 0 ? 'Back' : 'Screen ' + (l.to + 1)}" data-drag="${l.drag ? 1 : 0}" data-to="${l.to}" data-layer="${l.overlay ? (l.swap ? 2 : 1) : 0}" data-motion="${Number(l.motion ?? 0)}" style="left:${l.x}%;top:${l.y}%;width:${l.w}%;height:${l.h}%"></button>`
        })
        .join('')
      const anchor = slide.anchor ?? 'CENTER'
      function edge(first: boolean, last: boolean) {
        if (first) return 'start'
        return last ? 'end' : 'center'
      }
      const vertical = edge(anchor.startsWith('TOP'), anchor.startsWith('BOTTOM'))
      const horizontal = edge(anchor.endsWith('LEFT'), anchor.endsWith('RIGHT'))
      return `<main data-width="${Number(slide.designWidth ?? 0)}" data-x="${Number(slide.position?.x ?? 0)}" data-y="${Number(slide.position?.y ?? 0)}" data-manual="${slide.position ? 1 : 0}" data-place="${vertical} ${horizontal}" data-left="${Number(slide.left ?? -1)}" data-right="${Number(slide.right ?? -1)}" data-up="${Number(slide.up ?? -1)}" data-down="${Number(slide.down ?? -1)}" data-outside="${slide.outside ? 1 : 0}" data-dim="${Number(slide.dim ?? 0.4)}" ${index ? 'hidden' : ''}><img alt="Screen ${index + 1}" src="${slide.image}">${buttons}${textInputs(slide.fields)}${player(slide.media, slides.length)}</main>`
    })
    .join('')
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Prototype</title><style>[data-records] tr[aria-selected=true]{background:#dbeafe}[data-records] table{width:100%;border-collapse:collapse;font:14px system-ui}[data-records] input{background:white;position:sticky;top:0;width:100%;padding:5px}[data-records] td,[data-records] th{padding:4px;border:1px solid #ddd}body{margin:0;display:grid;place-items:center;background:#202124;min-height:100vh}main{position:relative;grid-area:1/1}main.modal{box-shadow:0 0 0 200vmax color(srgb 0 0 0 / var(--dim));z-index:1}main[inert]{pointer-events:none}#restart{z-index:50}img{display:block;max-width:100vw;max-height:100vh}button{position:absolute;background:transparent;border:0;cursor:pointer;padding:0}button[data-drag="1"]{touch-action:none;cursor:grab}body.hints main:not([inert]) button,button:hover,button:focus-visible{background:#0088ff30}#restart{position:fixed;right:8px;top:8px;background:#222;color:white;padding:6px;border-radius:6px}.record-cards table,.record-cards tbody{display:block;width:100%}.record-cards tbody tr:not([hidden]){display:grid;gap:4px;margin:8px;padding:10px;border:1px solid #cbd5e1;border-radius:10px;cursor:pointer}.record-cards td{border:none;overflow-wrap:anywhere}.record-cards td:first-child{font-weight:bold}.record-cards td::before{content:attr(data-title);color:#475569;margin-inline-end:8px}.record-cards thead{display:none}.record-cards tr[aria-selected=true]{background:#dbeafe}</style>${body}<button id="restart">Restart</button><script>
const slides=[...document.querySelectorAll('main')],stack=[];let active=[0],lastWheel=-Infinity;
for(const input of document.querySelectorAll('[data-records] input')){
 const rows=input.parentNode.querySelectorAll('tbody tr')
 if(input.parentNode.classList.contains('record-cards')){
 const titles=input.parentNode.querySelectorAll('th')
 for(const row of rows)Array.from(row.cells).forEach((td,i)=>td.dataset.title=titles[i].textContent)
 if(!rows.length){const empty=document.createElement('p');empty.textContent='0';empty.setAttribute('role','status');input.after(empty)}
 }
 for(const row of rows){
  row.tabIndex=0
  row.style.cursor='pointer'
  row.setAttribute('aria-selected','false')
  const choose=()=>{
   const enabled=row.getAttribute('aria-selected')!=='true'
   const start=Number(input.parentNode.dataset.records)
   if(start)Array.from(row.cells).forEach((cell,i)=>{
    for(const output of groups.get(String(start+i))||[])output.value=enabled?cell.textContent:''
   })
   for(const item of rows)item.setAttribute('aria-selected',String(enabled&&item===row))
  }
  row.addEventListener('click',choose)
  row.addEventListener('keydown',e=>{
   e.stopPropagation()
   if(!e.repeat&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose()}
  })
 }
 const bar=document.createElement('div')
 input.after(bar)
 const filters=Array.from(input.parentNode.querySelectorAll('th'),(th,i)=>{
  const select=document.createElement('select')
  select.setAttribute('aria-label','Filter by '+th.textContent)
  select.style.maxWidth='100%'
  select.add(new Option(th.textContent,''))
  const choices=Array.from(new Set(Array.from(rows,row=>row.cells[i].textContent)))
  choices.forEach((c,j)=>select.add(new Option(c||'∅',String(j+1))))
  select.selectedIndex=0
  select.addEventListener('change',filter)
  select.addEventListener('keydown',e=>e.stopPropagation())
  bar.append(select)
  return {select,choices}
 })
 function filter(){
  const q=input.value.trim().toLowerCase()
  for(const row of rows){
   row.hidden=filters.some(({select,choices},i)=>select.selectedIndex>0&&choices[select.selectedIndex-1]!==row.cells[i].textContent)||
     !Array.from(row.cells).some(c=>c.textContent.toLowerCase().includes(q))
  }
 }
 input.addEventListener('input',filter)
}
let timeout,autoSteps=0
const groups=new Map()
for(const field of document.querySelectorAll('input[data-slot]')){
 const id=field.dataset.slot
 if(!groups.has(id))groups.set(id,[])
 groups.get(id).push(field)
 field.addEventListener('input',()=>{
 for(const other of groups.get(id))if(other!==field)other.value=field.value.slice(0,128)
 })
}
for(const [i,slide] of slides.entries()){
 const el=slide.querySelector('video')
 if(!el)continue
 const fail=()=>{el.hidden=true;el.nextElementSibling.hidden=false}
 el.addEventListener('error',fail)
 if(el.error)fail()
 const advance=()=>{
 const to=Number(el.dataset.next),cue=Number(el.dataset.cue)
 if(el.dataset.fired||to<0||active.at(-1)!==i||!(cue===0?el.ended:el.currentTime>=cue))return
 el.dataset.fired='1'
 stack.push([active[0]])
 if(stack.length>Math.max(200,slides.length))stack.shift()
 show([to])
 }
 el.addEventListener('timeupdate',advance)
 el.addEventListener('ended',advance)
}
window.addEventListener('pagehide',()=>document.querySelectorAll('video').forEach(v=>v.pause()))
const inside=new Set()
function pointerAction(e,kind){
 const top=slides[active.at(-1)]
 if(!top.contains(e.target)&&kind!=='exit')return
 const rect=top.getBoundingClientRect()
 if(!rect.width||!rect.height)return
 const x=100*(e.clientX-rect.left)/rect.width,y=100*(e.clientY-rect.top)/rect.height
 for(const b of top.querySelectorAll('[data-pointer]')){
  const left=parseFloat(b.style.left),upper=parseFloat(b.style.top)
  const hit=kind!=='exit'&&x>=left&&x<left+parseFloat(b.style.width)&&y>=upper&&y<upper+parseFloat(b.style.height)
  const was=inside.has(b)
  if(kind!=='press'){if(hit)inside.add(b);else inside.delete(b)}
  if(b.dataset.pointer===(kind==='press'?(hit?'press':''):hit===was?'':hit?'enter':'leave')){
    b.click()
    return true
  }
 }
}
for(const s of slides)s.addEventListener('pointerleave',e=>{
 if(!gesture&&s===slides[active.at(-1)]&&e.pointerType!=='touch')pointerAction(e,'exit')
})
function placeDialogs(){
 const base=slides[active[0]]
 const rect=base.getBoundingClientRect()
 const scale=Number(base.dataset.width)>0?rect.width/Number(base.dataset.width):1
 for(const index of active.slice(1)){
   const el=slides[index]
   if(el.dataset.manual!=='1')continue
   el.style.position='fixed'
   el.style.placeSelf='start'
   el.style.left=rect.left+Number(el.dataset.x)*scale+'px'
   el.style.top=rect.top+Number(el.dataset.y)*scale+'px'
 }
}
window.addEventListener('resize',placeDialogs)
window.addEventListener('load',placeDialogs)
let outgoing
function show(next,ms=0,curve="linear",side="",push=false){
 const prior=slides[active.at(-1)]
 outgoing?.remove()
 outgoing=null
 inside.clear()
 resetDrag()
 clearTimeout(timeout)
 const timer=slides[next.at(-1)].querySelector('[data-delay]')
 if(timer&&autoSteps<100)timeout=setTimeout(()=>{autoSteps++;timer.click()},Number(timer.dataset.delay))
  active=next;
  slides.forEach((s,i)=>{
    const depth=active.indexOf(i);
    const video=s.querySelector('video')
    if(video){
      video.pause()
      video.dataset.fired=''
      if(video.readyState)video.currentTime=0
    }
    s.hidden=depth<0;
    s.inert=depth!==active.length-1;
    s.classList.toggle('modal',depth>0);
    if(depth<=0){s.style.position='';s.style.left='';s.style.top=''}
    s.style.placeSelf=depth>0?s.dataset.place:''
    s.style.zIndex=String(depth);
    s.style.setProperty('--dim',s.dataset.dim)
  });
  placeDialogs()
  const current=slides[active.at(-1)]
  current.getAnimations().forEach(animation=>animation.cancel())
  const x=100*(Number(side==='RIGHT')-Number(side==='LEFT'))
  const y=100*(Number(side==='BOTTOM')-Number(side==='TOP'))
  const frames=x||y?[{transform:'translate('+x+'%,'+y+'%)'},{transform:'none'}]:[{opacity:0},{opacity:1}]
  if(ms>0&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const timing={duration:ms,easing:CSS.supports('animation-timing-function',curve)?curve:'linear'}
    if(push&&(x||y)&&prior!==current&&prior.hidden){
      const ghost=prior.cloneNode(true)
      outgoing=ghost
      ghost.hidden=false
      ghost.inert=true
      ghost.setAttribute('aria-hidden','true')
      ghost.style.zIndex=current.style.zIndex
      current.before(ghost)
      const a=ghost.animate([{transform:'none'},{transform:'translate('+(-x)+'%,'+(-y)+'%)'}],timing)
      a.onfinish=a.oncancel=()=>ghost.remove()
    }
    current.animate(frames,timing)
  }
}
function back(){show(active.length>1?active.slice(0,-1):stack.pop()??[0])}
function scrollPage(d,horizontal=false){
  const to=Number(slides[active.at(-1)].dataset[horizontal?(d>0?'right':'left'):(d>0?'down':'up')])
  if(slides[to])show([...active.slice(0,-1),to])
}
let gesture
document.addEventListener('pointerdown',e=>{
 if(e.isPrimary&&e.button===0&&pointerAction(e,'press')){e.preventDefault();return}
 if(gesture&&gesture.id!==e.pointerId){resetDrag();return}
 if(e.isPrimary&&e.button===0&&(e.target.dataset.drag==='1'||e.target.dataset.release==='1')){
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,button:e.target}
  e.target.setPointerCapture(e.pointerId)
 }
})
function resetDrag(){
 if(gesture)gesture.button.closest('main').style.translate=''
 gesture=null
}
document.addEventListener('pointermove',e=>{
 if(!gesture&&e.pointerType!=='touch'&&e.isPrimary)pointerAction(e,'move')
 if(gesture?.id===e.pointerId&&gesture.button.dataset.release==='1'){
  if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>=14)gesture.cancelled=true
  return
 }
 if(!gesture||gesture.id!==e.pointerId||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 gesture.button.closest('main').style.translate=(e.clientX-gesture.x)+'px '+(e.clientY-gesture.y)+'px'
})
window.addEventListener('blur',resetDrag)
for(const name of ['lostpointercapture','pointercancel'])document.addEventListener(name,e=>{if(gesture?.id===e.pointerId)resetDrag()})
document.addEventListener('pointerup',e=>{
 if(!gesture||gesture.id!==e.pointerId)return
 const {x,y,button,cancelled}=gesture;resetDrag()
 if(button.dataset.release==='1'){
  if(!cancelled&&Math.hypot(e.clientX-x,e.clientY-y)<14&&button.closest('main')===slides[active.at(-1)])button.click()
  return
 }
 if(Math.hypot(e.clientX-x,e.clientY-y)>=14&&!button.closest('main').hidden)button.click()
})
document.addEventListener('click',e=>{
 if(e.target instanceof HTMLMediaElement)return
 if((e.target.dataset.drag==='1'||e.target.dataset.release==='1')&&e.detail>0)return
 if(e.target.id==='restart'){document.querySelectorAll('[data-records] select').forEach(s=>s.selectedIndex=0);document.querySelectorAll('[data-records] tr').forEach(r=>{r.hidden=false;if(r.hasAttribute('aria-selected'))r.setAttribute('aria-selected','false')});document.querySelectorAll('input').forEach(input=>input.value='');autoSteps=0;stack.length=0;show([0]);return}
 if(!e.target.matches('button')){
  const top=slides[active.at(-1)]
  if(active.length>1&&!top.contains(e.target)&&top.dataset.outside==='1')back()
  return
 }
 if(e.target.closest('main')!==slides[active.at(-1)])return
 const {to,layer,motion}=e.target.dataset,target=Number(to)
 if(target<0){back();return}
 if(Number(layer)){
  if(active.includes(target)||active.length>=13)return
  show([...(layer==='2'&&active.length>1?active.slice(0,-1):active),target],Number(motion),e.target.dataset.curve,e.target.dataset.from,e.target.dataset.push==='1')
 }else{
  stack.push([active[0]]);if(stack.length>Math.max(200,slides.length))stack.shift()
  show([target],Number(motion),e.target.dataset.curve,e.target.dataset.from,e.target.dataset.push==='1')
 }
})
document.addEventListener('wheel',e=>{if(e.target.closest?.('[data-records]'))return;if((e.deltaX||e.deltaY)&&performance.now()-lastWheel>160){const horizontal=e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY);scrollPage(horizontal?(e.deltaX||e.deltaY):e.deltaY,horizontal);lastWheel=performance.now()}})
document.addEventListener('keydown',e=>{if(e.target instanceof HTMLMediaElement)return
 if(e.target instanceof HTMLInputElement){if(e.key==='Escape')e.target.blur();return}if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return
 const match=[...slides[active.at(-1)].querySelectorAll('[data-key]')].find(el=>Number(el.dataset.key)===e.keyCode)
 if(match){e.preventDefault();match.click();return}
 if(e.key==='h'||e.key==='H')document.body.classList.toggle('hints')
 if(e.key==='ArrowRight')scrollPage(1,true)
 if(e.key==='ArrowLeft')scrollPage(-1,true)
 if(e.key==='Escape')back();if(e.key==='PageDown')scrollPage(1);if(e.key==='PageUp')scrollPage(-1)})
if(document.querySelector('[data-controller]')&&navigator.getGamepads){
 let held=new Map(),focused=true
 window.addEventListener('blur',()=>{focused=false;held.clear()})
 window.addEventListener('focus',()=>{focused=true;held.clear()})
 document.addEventListener('visibilitychange',()=>held.clear())
 window.addEventListener('gamepaddisconnected',e=>held.delete(e.gamepad.index))
 function poll(){
   const next=new Map()
   const pressed=new Set()
   try{
    for(const pad of navigator.getGamepads()){
      if(!pad?.connected||pad.mapping!=='standard')continue
      const prior=held.get(pad.index),previous=prior?.id===pad.id?prior:undefined,keys=new Set()
      for(const [i,b] of pad.buttons.entries())if((i===6||i===7)&&Number.isFinite(b.value)?b.value>=(previous?.keys.has(i)?0.35:0.65):b.pressed)keys.add(i)
      const [x=0,y=0]=pad.axes??[]
      for(const [i,v] of [-y,y,-x,x].entries())if(v>=(previous?.keys.has(i+12)?0.35:0.65))keys.add(i+12)
      if(previous&&previous.id===pad.id)for(const i of keys)if(!previous.keys.has(i))pressed.add(i)
      next.set(pad.index,{id:pad.id,keys})
    }
    held=next
   }catch{held.clear();pressed.clear()}
   if(pressed.size&&focused&&!document.hidden&&!document.activeElement?.closest('input,textarea,select,[contenteditable]'))
    for(const link of slides[active.at(-1)].querySelectorAll('[data-controller]')){
      if(pressed.has(Number(link.dataset.controller))){link.click();break}
    }
   requestAnimationFrame(poll)
 }
 requestAnimationFrame(poll)
}
show([0])
</script>`
}
