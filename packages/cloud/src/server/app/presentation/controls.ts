/** Static controls only. Destinations are links built by the server, never document expressions. */
export const presentationControls = String.raw`
let depth=Number(new URLSearchParams(location.search).get('auto')||0)
const embedded=location.href==='about:srcdoc'&&parent!==window
const answers=new Map()
const channel=embedded?new MessageChannel():null
const assign=(slot,value)=>{
 answers.set(slot,value)
 for(const peer of document.querySelectorAll('input[data-slot]'))if(Number(peer.dataset.slot)===slot&&peer.value!==value)peer.value=value
}
if(channel){
 document.querySelector('[data-restart]').remove()
 channel.port1.onmessage=({data})=>{
  depth=data.depth
  for(const [slot,value] of data.answers)assign(slot,value)
  channel.port1.postMessage('loaded')
  startTimer()
 }
 parent.postMessage('ready','*',[channel.port2])
}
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
    assign(start+i,enabled?cell.textContent:'')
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
  select.addEventListener('change',filter)
  select.addEventListener('keydown',e=>e.stopPropagation())
  bar.append(select)
  return {select,choices}
 })
 function filter(){
  const q=input.value.trim().toLowerCase()
  for(const row of rows){
   row.hidden=filters.some(({select,choices},i)=>select.value&&choices[Number(select.value)-1]!==row.cells[i].textContent)||
     !Array.from(row.cells).some(c=>c.textContent.toLowerCase().includes(q))
  }
 }
 input.addEventListener('input',filter)
}
for(const input of document.querySelectorAll('input[data-slot]')){
 if(Number(input.dataset.slot))input.addEventListener('input',()=>{
  assign(Number(input.dataset.slot),input.value)
 })
}
let gesture
let leaving=false
function go(link,automatic=false){
 if(!link||leaving)return
 const url=new URL(link.href)
 if(automatic){

  if(!Number.isInteger(depth)||depth<0||depth>=100)return
  url.searchParams.set('auto',String(depth+1))
 }
 leaving=true
 if(channel)channel.port1.postMessage({target:url.href,answers:[...answers]})
 else location.assign(url.href)
}
function reset(){gesture=undefined}
window.addEventListener('blur',reset)
window.addEventListener('pageshow',()=>{leaving=false;reset()})
document.addEventListener('keydown',event=>{
 if(event.target instanceof HTMLInputElement){
  if(event.key==='Escape')event.target.blur()
  return
 }
 if(event.repeat||event.ctrlKey||event.metaKey||event.altKey)return
 const link=Array.from(document.querySelectorAll('[data-key]')).find(a=>Number(a.dataset.key)===event.keyCode)
 if(link){event.preventDefault();go(link)}
 else if(event.key==='Escape')go(document.querySelector('[data-escape]'))
})
function scrollByKey(horizontal,delta){
 if(!delta)return
 const [prev,next]=horizontal?[37,39]:[33,34]
 go(document.querySelector('[data-scroll="'+(delta>0?next:prev)+'"]'))
}
document.addEventListener('wheel',e=>{if(e.target.closest?.('[data-records]'))return;
 if(e.ctrlKey||e.metaKey||e.altKey)return
 const horizontal=e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)
 scrollByKey(horizontal,horizontal?(e.deltaX||e.deltaY):e.deltaY)
},{passive:true})
document.addEventListener('pointerdown',e=>{
 if(gesture&&gesture.id!==e.pointerId){reset();return}
 if(!e.isPrimary||e.button!==0||!e.target.matches('[data-drag]'))return
 e.target.setPointerCapture(e.pointerId)
 gesture={id:e.pointerId,x:e.clientX,y:e.clientY,link:e.target}
})
document.addEventListener('click',e=>{
 if(e.target.matches('[data-drag]'))e.preventDefault()
 else if(channel&&e.target.matches('a')){e.preventDefault();go(e.target)}
})
for(const event of ['pointercancel','lostpointercapture'])document.addEventListener(event,e=>{
 if(gesture?.id===e.pointerId)reset()
})
document.addEventListener('pointerup',e=>{
 if(!gesture||gesture.id!==e.pointerId)return
 const {x,y,link}=gesture
 reset()
 if(Math.hypot(e.clientX-x,e.clientY-y)>=14)go(link)
})
if(!channel)startTimer()
function startTimer(){
const timer=document.querySelector('[data-timer]')
if(timer)setTimeout(()=>go(timer,true),Number(timer.dataset.timer))
}
`
