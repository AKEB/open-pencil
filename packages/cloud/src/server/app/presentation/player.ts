/** Only this fixed shell has access to the Cloud session. Each screen runs in a fresh opaque origin. */
export const player = String.raw`
const nonce=document.currentScript.nonce
const root=new URL('./',location.href)
const viewport=document.querySelector('main')
const restart=document.querySelector('button')
const options={redirect:'error',cache:'no-store'}
let answers=[]
let depth=0
let frame
let revision=0
let stopped=false
function stop(){
 stopped=true
 revision++
 answers=[]
 frame=undefined
 viewport.textContent='Presentation unavailable'
 restart.disabled=true
 clearInterval(pulse)
}
async function verify(){
 try{
  const response=await fetch('?check=1',{...options,signal:AbortSignal.timeout(5000)})
  if(response.status!==204)stop()
 }catch{stop()}
}
async function show(target){
 if(stopped)return
 const id=++revision
 viewport.replaceChildren()
 frame=undefined
 try{
  const url=new URL(target,root)
  if(url.origin!==root.origin||!url.pathname.startsWith(root.pathname)||
    !/^\d{1,2}$/.test(url.pathname.slice(root.pathname.length))||url.hash||url.search.length>1200||
    [...url.searchParams].some(([k,v])=>!['trail','layers','auto'].includes(k)||!/^\d+(,\d+)*$/.test(v)))return stop()
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(15000)})
  if(!response.ok||response.headers.get('X-Presentation-Screen')!=='1')return stop()
  const content=await response.text()
  if(id!==revision)return
  depth=Number(url.searchParams.get('auto')||0)
  frame=document.createElement('iframe')
  frame.title='Prototype'
  frame.sandbox='allow-scripts'
  frame.srcdoc=content.replace(/<script nonce="[a-f0-9]{32}">/,'<script nonce="'+nonce+'">')
  viewport.replaceChildren(frame)
 }catch{if(id===revision)stop()}
}
window.addEventListener('message',event=>{
 const port=event.ports[0]
 if(!frame||frame.contentWindow!==event.source||event.origin!=='null'||event.data!=='ready'||!port||frame.dataset.ready)return
 const id=revision
 frame.dataset.ready='loading'
 port.onmessage=({data})=>{
  if(id!==revision)return
  if(data==='loaded'){frame.dataset.ready='true';return}
  port.close()
  answers=data.answers
  show(data.target)
 }
 port.postMessage({answers,depth})
 frame.focus()
})
restart.onclick=()=>{answers=[];show('0')}
window.addEventListener('pagehide',stop)
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!stopped)verify()})
const pulse=setInterval(verify,5000)
const params=new URLSearchParams(location.search)
const start=params.get('start')||'0'
params.delete('start')
if(/^(0|[1-9]\d?)$/.test(start))show(start+(params.size?'?'+params.toString():''))
else stop()
`
