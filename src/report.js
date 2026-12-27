// Writes the report page: one self-contained HTML file with playable replays.
import { replay } from './run.js';
import { dangerCells } from './nav.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pct = (x) => `${Math.round(x * 100)}%`;

// Keep only the part of the round around the moment that matters.
export function clip(game, saved, focus) {
  const from = focus === 0 ? 0 : Math.max(0, focus - 40);
  const { frames } = replay(game, saved, saved.actions, from, from + 159);
  let last = '';
  return frames.map((f) => {
    const map = f.map.map((r) => r.map((c) => ({ wall: '#', floor: '.', void: ' ', goal: '>', door: 'D', gate: 'G', ledge: 'v' })[c] ?? '.').join('')).join('\n');
    const out = { t: f.t, a: f.action, p: [f.player.x, f.player.y, f.player.hp, f.player.maxHp], s: f.score,
      o: f.things.map((o) => [o.kind, o.role, o.x, o.y, o.danger ? dangerCells(o) : 0]),
      e: f.crash ? `CRASH: ${f.crash}` : f.events.map((e) => ({ damage: `hit by ${e.by} (-${e.amount})`, kill: `killed ${e.target}`, score: `+${e.amount} from ${e.source}`, pickup: `picked up ${e.item}`, telegraph: `${e.by} winds up`, won: 'reached the exit', lost: 'died', heal: 'used a potion' })[e.type]).filter(Boolean).join(', ') };
    if (map !== last) out.m = last = map;
    return out;
  });
}

export function html(report, clips) {
  const { findings, summary, meta } = report;
  const bots = Object.keys(summary[0].bots);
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
.player{margin-top:12px}.player canvas{display:block;max-width:100%;border-radius:6px}.bar{display:flex;gap:10px;align-items:center;margin-top:8px}.bar input{flex:1;min-width:0;accent-color:var(--accent)}.say{min-height:1.5em;font-size:.9rem}
.key{font-size:.9rem}.key b{display:inline-block;width:12px;height:12px;border-radius:3px;margin:0 5px 0 12px;vertical-align:-1px}.key b:first-child{margin-left:0}
</style><main><h1>Gremlin report: ${esc(meta.game)}</h1>
<p class="dim">${meta.rounds.toLocaleString('en-US')} rounds in ${meta.seconds}s. ${findings.length ? `${findings.length} problems: ${['high', 'medium', 'low'].filter(count).map((s) => `${count(s)} ${s}`).join(', ')}.` : 'No problems found.'}</p>
<h2>Problems</h2>${findings.map((f) => `<article><span class="sev ${f.severity}">${f.severity[0].toUpperCase() + f.severity.slice(1)}</span><h3>${esc(f.title)}</h3><p>${esc(f.detail)}</p><button data-clip="${f.id}">Watch replay</button><div class="player" hidden></div></article>`).join('') || '<p>Nothing to report. The bots only check for the kinds of problems they know about, so play it yourself too.</p>'}
<h2>Rounds won</h2><p class="dim">The Gremlin bot tries to break things, not to win, so ignore its wins.</p><div class="scroll"><table><tr><th>Level</th>${bots.map((b) => `<th>${b[0].toUpperCase() + b.slice(1)}</th>`).join('')}<th>Typical win-seeking round</th></tr>
${summary.map((s) => `<tr><td>${esc(s.level)}. ${esc(s.name)}</td>${bots.map((b) => `<td>${pct(s.bots[b].won)}</td>`).join('')}<td>${(s.bots.careful ?? Object.values(s.bots)[0]).medianSeconds.toFixed(1)}s</td></tr>`).join('')}</table></div>
${report.floors ? `<h2>How far runs get</h2><div class="scroll"><table><tr><th>Reaches floor</th>${Object.values(report.floors)[0].map((_, i) => `<th>${i + 1}</th>`).join('')}</tr>${Object.entries(report.floors).map(([b, f]) => `<tr><td>${b[0].toUpperCase() + b.slice(1)}</td>${f.map((x) => `<td>${pct(x)}</td>`).join('')}</tr>`).join('')}</table></div>` : ''}
<h2>Replay colors</h2><p class="key"><b style="background:#4cc38a"></b>player<b style="background:#e5534b"></b>enemy<b style="background:#f2b84b"></b>item<b style="background:#5aa9e6"></b>exit<b style="background:#a06a3a"></b>door or gate<b style="background:#7d6bb0"></b>one-way drop</p>
</main><script>const CLIPS=${JSON.stringify(clips).replace(/</g, '\\u003c')};
document.querySelectorAll('[data-clip]').forEach(b=>b.onclick=()=>{const box=b.nextElementSibling;if(!box.hidden){box.hidden=true;box.stop();b.textContent='Watch replay';return}box.hidden=false;b.textContent='Close replay';if(box.stop){box.go();return}open(box,CLIPS[b.dataset.clip])});
function open(box,F){box.innerHTML='<canvas></canvas><div class="bar"><button>Pause</button><input type="range" min="0" max="'+(F.length-1)+'" value="0" aria-label="Replay position"></div><p class="say dim" aria-live="off"></p>';
const c=box.querySelector('canvas'),g=c.getContext('2d'),r=box.querySelector('input'),btn=box.querySelector('button'),say=box.querySelector('p');let i=0,timer=0;const S=28,rows=F[0].m.split('\\n'),W=rows[0].length+2,H=rows.length+2;c.width=W*S;c.height=H*S;
const sq=(x,y,col,k=0)=>{g.fillStyle=col;g.fillRect((x+1)*S+k,(y+1)*S+k,S-2*k,S-2*k)};
function draw(){const f=F[i];let m;for(let j=i;j>=0;j--)if(F[j].m){m=F[j].m.split('\\n');break}g.fillStyle='#0b0d0c';g.fillRect(0,0,c.width,c.height);
m.forEach((row,y)=>[...row].forEach((k,x)=>{if(k!==' ')sq(x,y,{'#':'#4a534e','>':'#5aa9e6',D:'#a06a3a',G:'#a06a3a',v:'#7d6bb0'}[k]||'#232a26')}));
for(const [k,role,x,y,d] of f.o)if(d)for(const [a,b] of d)sq(a,b,'rgba(229,83,75,.4)');
g.font='bold 14px system-ui';g.textAlign='center';g.textBaseline='middle';for(const [k,role,x,y] of f.o){sq(x,y,role==='enemy'?'#e5534b':'#f2b84b',role==='enemy'?3:7);g.fillStyle='#111';g.fillText(k[0].toUpperCase(),(x+1.5)*S,(y+1.5)*S+1)}
sq(f.p[0],f.p[1],'#4cc38a',4);r.value=i;if(f.e||i===0)box.last=f.e;say.textContent='Tick '+f.t+' · health '+f.p[2]+'/'+f.p[3]+' · score '+f.s+(box.last?' · '+box.last:'')}
const tick=()=>{if(i<F.length-1){i++;draw()}else{box.stop()}};box.stop=()=>{clearInterval(timer);timer=0;btn.textContent='Play'};box.go=()=>{if(i>=F.length-1)i=0;clearInterval(timer);timer=setInterval(tick,90);btn.textContent='Pause'};
btn.onclick=()=>timer?box.stop():box.go();r.oninput=()=>{box.stop();i=+r.value;box.last='';draw()};draw();box.go()}
</script></html>`;
}
