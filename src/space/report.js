import { makeView } from './view.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pct = (x) => `${Math.round(x * 100)}%`;

export function page(report, findings) {
  const { meta, summary } = report, clips = Object.fromEntries(findings.map((f) => [f.id, f.clip]));
  const count = (s) => findings.filter((f) => f.severity === s).length;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gremlin report: ${esc(meta.game)}</title><style>
:root{--bg:#f7f7f4;--card:#fff;--ink:#1d2320;--dim:#626b66;--line:#dcdfd9;--high:#b3261e;--medium:#8a5a00;--low:#3c6470;--accent:#2f6f4f;color-scheme:light}
@media(prefers-color-scheme:dark){:root{--bg:#141816;--card:#1d2320;--ink:#e8ece9;--dim:#9ca8a1;--line:#343c38;--high:#ff8a80;--medium:#f0b95a;--low:#8cc3d2;--accent:#7fcf9f;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:900px;margin:auto;padding:32px 16px 64px}
h1{font-size:1.7rem;margin:0}h2{font-size:1.2rem;margin:40px 0 12px}h3{font-size:1.05rem;margin:0}.dim{color:var(--dim)}p{margin:6px 0}
article{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px;margin:12px 0}.sev{font-size:.85rem;font-weight:600}.high{color:var(--high)}.medium{color:var(--medium)}.low{color:var(--low)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid var(--line);white-space:nowrap}
button{font:inherit;color:var(--accent);background:none;border:1px solid var(--line);border-radius:6px;padding:6px 12px;cursor:pointer}button:hover{border-color:var(--accent)}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.player{margin-top:12px}.player canvas{display:block;width:100%;border-radius:6px}.bar{display:flex;gap:10px;align-items:center;margin-top:8px}.bar input{flex:1;min-width:0;accent-color:var(--accent)}.say{min-height:1.5em;font-size:.9rem}
</style><main><h1>Gremlin report: ${esc(meta.game)}</h1>
<p class="dim">${meta.moves.toLocaleString('en-US')} moves in ${meta.seconds}s. ${findings.length ? `${findings.length} problems: ${['high', 'medium', 'low'].filter(count).map((s) => `${count(s)} ${s}`).join(', ')}.` : meta.unfinished ? 'No problems so far.' : 'No problems found.'}${meta.unfinished ? ` This test is not finished: level${meta.unfinished.length > 1 ? 's' : ''} ${meta.unfinished.map(esc).join(', ')} still to come.` : ''}</p>
<h2>Problems</h2>${findings.map((f) => `<article><span class="sev ${f.severity}">${f.severity[0].toUpperCase() + f.severity.slice(1)}</span><h3>${esc(f.title)}</h3><p>${esc(f.detail)}${String(f.level).includes(',') ? ` Seen on levels ${esc(f.level)}.` : ''}</p><button data-clip="${f.id}">Watch replay</button><div class="player" hidden></div></article>`).join('') || '<p>Nothing to report. Gremlin only checks for the kinds of problems it knows about, so play it yourself too.</p>'}
<h2>Levels</h2><p class="dim">The fastest finish is the quickest route Gremlin found by trying random moves, not a target. The hardest jump is the one most likely to fail with normal human timing, on the easiest route.</p>
<div class="scroll"><table><tr><th>Level</th><th>Fastest finish</th><th>Hardest jump works</th><th>Coins reached</th></tr>${summary.map((s) => `<tr><td>${esc(s.level)}. ${esc(s.name)}</td><td>${s.won ? `${s.seconds.toFixed(1)}s` : s.endless ? 'No goal found' : 'Never finished'}</td><td>${s.jumps.length ? pct(Math.min(...s.jumps.map((j) => j.success))) : 'n/a'}</td><td>${s.coins.replace('/', ' of ')}</td></tr>`).join('')}</table></div>
</main><script>const CLIPS=${JSON.stringify(clips).replace(/</g, '\\u003c')};${makeView}
let openBox=null;document.querySelectorAll('[data-clip]').forEach(b=>b.onclick=()=>{const box=b.nextElementSibling,was=openBox===box;if(openBox){openBox.close();openBox=null}if(!was){show(box,b,CLIPS[b.dataset.clip]);openBox=box}});
function show(box,b,C){box.hidden=false;b.textContent='Close replay';box.innerHTML='<canvas width="864" height="460"></canvas><div class="bar"><button>Pause</button><input type="range" min="0" max="'+(C.frames.length-1)+'" value="0" aria-label="Replay position"></div><p class="say dim"></p>';
const v=makeView(box.querySelector('canvas')),r=box.querySelector('input'),btn=box.querySelector('button'),say=box.querySelector('p');let i=0,timer=0;
const draw=(snap)=>{const f=C.frames[i];r.value=i;say.textContent='Health '+f.h+(C.hp?' of '+C.hp:'')+' · height '+f.p[1].toFixed(1)+' m'+(f.e?' · '+f.e:'');if(v)v.draw({size:C.size,boxes:C.fixed.filter((b,k)=>!(f.o&&f.o.includes(C.ids[k]))).concat(f.m),things:f.t,p:f.p},snap);else say.textContent='This browser cannot show 3D. '+say.textContent};
const stop=()=>{clearInterval(timer);timer=0;btn.textContent='Play'},go=()=>{if(i>=C.frames.length-1)i=0;timer=setInterval(()=>{if(i<C.frames.length-1){i++;draw()}else stop()},33);btn.textContent='Pause'};
btn.onclick=()=>timer?stop():go();r.oninput=()=>{stop();i=+r.value;draw(true)};box.close=()=>{stop();v&&v.lost();box.hidden=true;box.innerHTML='';b.textContent='Watch replay'};draw(true);go()}
</script></html>`;
}
