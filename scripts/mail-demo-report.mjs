// A self-contained walkthrough of the verified synthetic run. No profile,
// service configuration, message IDs or raw transport data are exported.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export function saveTour(
  slides,
  subject,
  { reconnect, expiry, quiet, relay, inflight, pair, twins, authors, receipts, capacity, wake, restore },
) {
  const topic = receipts
    ? '没有回执，还要再发吗'
    : authors
      ? '同一句话，回复给谁'
      : twins
        ? '同一句话，私聊还是群聊'
        : pair
          ? '两条待核实，谁先完成'
          : inflight
            ? '三封同名信，两次重连'
            : relay
              ? '重连后的同名来信'
              : quiet
                ? '静音结束时的五封信'
                : expiry
                  ? '四封信 · 唤醒后再核对'
                  : reconnect
                    ? '四封信 · 断线再连接'
                    : '同名的四封信'
  const heading = restore
    ? '静音结束，首页该显示几封信'
    : wake
      ? '满箱醒来，三封信同时到期'
      : capacity
        ? '第 61 封信，谁来让位'
        : topic
  const folder = mkdtempSync(resolve(import.meta.dirname, '../.tmp/mail-tour-'))
  const trace = slides.map(({ image, ...step }) => step)
  writeFileSync(join(folder, 'steps.json'), JSON.stringify({ subject, steps: trace }, null, 2) + '\n')
  const file = join(folder, 'index.html')
  const data = JSON.stringify(slides).replaceAll('<', '\\u003c')
  writeFileSync(
    file,
    `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${heading} · 洄语收件演示</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:light;--ink:#153d37;--light:#5a706a;--sea:#076f5e;--line:#cfdfda}
body{margin:0;background:#eff5f2;color:var(--ink);font:16px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(1440px,94vw);margin:auto;padding:clamp(12px,3vh,36px) 0}
header,footer,nav,.line{display:flex;align-items:center;justify-content:space-between;gap:12px}
header>div{display:flex;align-items:center;gap:12px}
svg{width:42px;color:var(--sea)}
h1,h2,p,figure,dl,dd,dialog{margin:0}
h1{font-size:clamp(18px,2vw,24px);letter-spacing:.02em}
small,footer,figcaption{color:var(--light);font-size:13px}
button,select{cursor:pointer;color:inherit;font:inherit}
select{max-width:90vw;border-radius:9px;background:white;padding:8px 16px;border:1px solid var(--line);font-size:14px}
button{border:0;border-radius:12px;background:#e9f3f0;padding:11px 20px;font-size:15px;font-weight:600}
button:disabled{opacity:.45;cursor:default}
button:enabled:hover{filter:brightness(.94)}
:focus-visible{outline:3px solid #be7822;outline-offset:3px}
#track{display:flex;gap:5px;margin:20px 0}
#track i{height:4px;flex:1;border-radius:4px;background:var(--line)}
#track i.on,#next{background:var(--sea);color:white}
section{display:grid;grid-template-columns:minmax(0,1fr) minmax(340px,29%);gap:clamp(16px,2vw,32px);align-items:start}
#expand{display:block;cursor:zoom-in;padding:0;background:white;width:100%;overflow:hidden;border-radius:16px;box-shadow:0 6px 26px #1e433612,0 0 0 1px var(--line)}
img{display:block;width:100%}
figcaption{margin:12px 0}
article{background:#fff;border:1px solid var(--line);border-radius:18px;padding:clamp(18px,2vw,30px)}
h2{font-size:clamp(22px,1.85vw,28px);margin:9px 0 14px;line-height:1.35;text-wrap:balance}
#page{font:600 14px ui-monospace,monospace;letter-spacing:.08em;color:var(--sea)}
#clock{font-size:14px;color:#075950;background:#e6f2ee;border-radius:8px;padding:6px 10px;margin:7px 0 12px;font-variant-numeric:tabular-nums}
#result{border-left:3px solid #5aa38e;font-size:15px;padding:10px 14px;background:#f0f7f4;margin:19px 0}
dl{display:grid;grid-template-columns:repeat(${slides[0].counts.length},1fr);text-align:center;margin:9px 0 17px}
dt{color:var(--light);font-size:13px}
dd{font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}
nav{border-top:1px solid var(--line);padding-top:19px;margin-top:20px}
#next{flex:1}
footer{flex-wrap:wrap;padding:10px 0}
dialog{margin:auto;padding:0;border:0;border-radius:12px;max-width:96vw;max-height:96vh}
dialog::backdrop{background:#0a211ed9}
dialog button{display:block;cursor:zoom-out;padding:0;border-radius:0}
dialog img{width:1180px;max-width:none}
@media(max-width:960px){section{grid-template-columns:1fr}article{max-width:none}figcaption{margin-bottom:0}header{flex-wrap:wrap}nav{margin-top:10px}}
@media(max-width:600px){header small,footer span:last-child{display:none}select{width:100%;max-width:100%}#track{margin:12px 0}figcaption{font-size:12px}main{padding:14px 0}h2{font-size:22px}section{gap:12px}}
</style>
<main>
<header><div><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect width="48" height="48" rx="15" fill="currentColor"/><path d="M10 25 Q17 15 24 23 T38 21 M10 32 Q17 22 24 30 T38 28" stroke="white" stroke-width="2.4" stroke-linecap="round"/><circle cx="31" cy="14" r="3" fill="#ffd597"/></svg><div><h1>${heading}</h1><small>洄语 · 收件箱离线演示</small></div></div>
<select id="jump" aria-label="跳到步骤"></select></header>
<div id="track" aria-hidden="true"></div>
<section>
<figure><button id="expand" aria-label="放大本步实测截图"><img id="shot" width="1180" style="height:auto" alt=""></button>
<figcaption>本机实测截图 · 点击放大，按 Esc 返回。${authors || receipts || capacity || wake || restore ? 'QQ 网关在本机模拟，未连接真实账号。' : '演示只使用合成消息和屏幕旋钮。'}</figcaption></figure>
<article>
<div aria-live="polite">
<div class="line"><span id="page"></span><small>连续操作记录</small></div>
<h2 id="title"></h2><p id="clock" hidden></p><p id="instruction"></p>
<p id="result"></p>
<div class="line"><small>全箱实测</small><small id="input"></small></div>
<dl></dl>
</div>
<nav aria-label="步骤"><button id="prev">← 上一步</button><button id="next">下一步 →</button></nav>
</article>
</section>
<footer><span>本地模拟 · ${subject === '开发版' ? subject : '打包版 ' + subject.slice(0, 12)}</span><span>可用键盘 ← → 翻页</span></footer>
</main>
<dialog aria-label="原尺寸截图"><button aria-label="返回步骤"><img alt=""></button></dialog>
<script type="application/json" id="frames">${data}</script>
<script>
const get=id=>document.getElementById(id)
const frames=JSON.parse(get('frames').textContent)
const zoom=document.querySelector('dialog')
let current=0
const num=n=>String(n).padStart(2,'0')
const counts=['总数','待回复','待核实','已核实','已回复','${expiry || quiet || wake || restore ? '已过期' : '已失效'}'].slice(0,frames[0].counts.length).map(label=>{
  const item=document.createElement('div'),term=document.createElement('dt'),value=document.createElement('dd')
  term.textContent=label
  item.append(term,value)
  document.querySelector('dl').append(item)
  return value
})
frames.forEach((step,i)=>{
  get('jump').add(new Option(num(i+1)+'　'+step.title,i))
  get('track').append(document.createElement('i'))
})
function show(i){
  current=Math.max(0,Math.min(frames.length-1,i))
  const step=frames[current]
  get('jump').selectedIndex=current
  get('page').textContent=num(current+1)+' / '+frames.length
  for(const key of ['title','instruction','result']) get(key).textContent=step[key]
  get('clock').hidden=!step.clock&&!step.delivery
  if(step.delivery){
    get('clock').textContent='模拟 QQ · 提交回复 '+step.delivery.sent+' 次 · 拦截重投 '+step.delivery.blocked+' 次'
    if(step.delivery.rejected!==undefined)get('clock').textContent+=' · 满箱未收 '+step.delivery.rejected+' 次 · 自动让位 '+step.delivery.replaced+' 次'
    if(step.clock){
      const time=step.clock.offset===-900000?'到期前 15 分钟':step.clock.offset===-3000000?'到期前 50 分钟':step.clock.offset===0?'第一批到期':step.clock.offset===-30000?'到期前 30 秒':'到期前 1 小时'
      get('clock').textContent=time+' · 临期 '+step.clock.urgent+' 封 · '+(step.clock.sidebar?'侧栏 '+step.clock.sidebar+' · ':'')+get('clock').textContent
    }
  }else if(step.clock?.sidebar && step.clock.urgent===undefined){
    get('clock').textContent='模拟时钟 · '+(step.clock.offset===0?'全局恢复时点':'全局恢复前 15 分钟')+' · 侧栏 '+step.clock.sidebar
  }else if(step.clock){
    const {offset,urgent}=step.clock
    const distance=Math.abs(offset)
    const value=distance===600001?'10 分钟零 1 毫秒':distance%60000===0?distance/60000+' 分钟':distance%1000===0?distance/1000+' 秒':distance+' 毫秒'
    const label=offset===0?'恰好到期':(offset<0?'到期前 ':'到期后 ')+value
    get('clock').textContent='模拟时钟 · '+label+' · 临期 '+urgent+' 封'+(step.clock.sidebar?' · 侧栏 '+step.clock.sidebar:'')
  }
  get('input').textContent='累计旋转 '+step.turns+' 格 · 按下 '+step.presses+' 次'
  get('shot').alt=step.title+' · '+step.result
  get('shot').src='data:image/png;base64,'+step.image
  counts.forEach((dd,j)=>dd.textContent=step.counts[j])
  Array.from(get('track').children).forEach((el,j)=>el.classList.toggle('on',j<=current))
  get('prev').disabled=!current
  get('next').textContent=current===frames.length-1?'从头查看 ↺':'下一步 →'
}
get('jump').onchange=e=>show(e.target.selectedIndex)
get('prev').onclick=()=>show(current-1)
get('next').onclick=()=>show((current+1)%frames.length)
get('expand').onclick=()=>{
  zoom.querySelector('img').src=get('shot').src
  zoom.showModal()
  zoom.scrollTo(0,0)
}
zoom.onclick=()=>zoom.close()
document.addEventListener('keydown',e=>{
  if(zoom.open || e.target===get('jump') || e.altKey || e.metaKey || e.ctrlKey)return
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(current+(e.key==='ArrowRight'?1:-1))}
})
show(0)
</script>
</html>`,
  )
  console.log('离线演示 · ' + file)
}
