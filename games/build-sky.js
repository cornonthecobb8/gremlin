// Builds games/sky/play.html: the 3D platformer with keyboard controls, in one file.
import fs from 'node:fs';
import { makeView } from '../src/space/view.js';

const dir = new URL('./sky/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8').replace(/^import .*$/gm, '').replace(/^export default (.*);$/gm, '').replace(/^export /gm, '');
const wrap = (f, pre = '') => `(()=>{${pre}${read(f)}\nreturn{rules,levels}})()`;
fs.writeFileSync(new URL('play.html', dir), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sky Steps</title><style>
body{margin:0;background:#1a2129;color:#e8ece9;font:16px/1.5 system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:20px 16px}h1{font-size:1.4rem;margin:0 0 8px}canvas{display:block;width:100%;border-radius:6px;margin:12px 0}
select,button{font:inherit;color:inherit;background:#26303a;border:1px solid #4a5663;border-radius:6px;padding:6px 10px}p{margin:8px 0;color:#b7c1ca}#s{color:#e8ece9;min-height:1.5em}label{margin-right:12px}</style>
<main><h1>Sky Steps</h1><label>Version <select id="ver"><option value="fixed">Fixed</option><option value="broken">With planted bugs</option></select></label><label>Level <select id="l"></select></label><button id="r">Restart (R)</button><canvas id="c" width="1000" height="560"></canvas><p id="s" aria-live="polite"></p>
<p>Move: arrow keys or WASD. Jump: Space. Reach the yellow box. Blue platforms move, purple pads bounce you, and orange is lava. Your shadow shows where you will land.</p></main>
<script>(()=>{${read('engine.js')}
const broken=${wrap('sky.js')};const fixed=${wrap('sky-fixed.js', 'const{rules:r,levels:l}=broken;')};
const makeView=${makeView};
const games={fixed:makePlatformer({name:'sky-fixed',...fixed}),broken:makePlatformer({name:'sky',...broken})},$=(i)=>document.getElementById(i),view=makeView($('c')),down=new Set();
let game,s,note='',noteFor=0,jumpFor=0;
const KEY={ArrowUp:'n',w:'n',ArrowRight:'e',d:'e',ArrowDown:'s',s:'s',ArrowLeft:'w',a:'w',' ':'jump'},keyOf=(e)=>KEY[e.key.length===1?e.key.toLowerCase():e.key];
const start=()=>{game=games[$('ver').value];s=game.create({level:$('l').value});note='';noteFor=0;draw(true)};
for(const k of games.fixed.levels)$('l').add(new Option(k+'. '+games.fixed.levelNames[k],k));
onkeydown=(e)=>{if(e.ctrlKey||e.metaKey||e.altKey)return;if(e.key.toLowerCase()==='r')return start();const k=keyOf(e);if(!k)return;e.preventDefault();document.activeElement.blur();if(k==='jump'&&!e.repeat)jumpFor=4;down.add(k)};onkeyup=(e)=>down.delete(keyOf(e));onblur=()=>down.clear();
$('l').onchange=$('ver').onchange=start;$('r').onclick=()=>{$('r').blur();start()};
function draw(snap){const o=game.observe(s),p=o.player;if(view)view.draw({boxes:game.boxes(s).filter(b=>!(b.kind==='door'&&!b.solid)).map(b=>[b.kind,b.x,b.y,b.z,b.w,b.h,b.d]),things:o.things.map(t=>[t.kind,t.x,t.y,t.z]),p:[p.x,p.y,p.z]},snap);
$('s').textContent=(view?'':'This browser cannot show 3D. ')+'Health '+p.hp+' of 3 · score '+o.score+' · time '+(s.tick/30).toFixed(1)+'s'+(p.keys?' · key':'')+(note?' · '+note:'')}
function tick(){if(s.status!=='playing')return;let a=(down.has('n')&&!down.has('s')?'n':down.has('s')&&!down.has('n')?'s':'')+(down.has('e')&&!down.has('w')?'e':down.has('w')&&!down.has('e')?'w':'');if(jumpFor>0){jumpFor--;a=a?a+'+jump':'jump'}
game.step(s,a||'wait');if(noteFor>0&&--noteFor===0)note='';let snap=false;for(const e of s.events){if(e.type==='jump')jumpFor=0;const m={damage:'Ouch: '+e.by,score:'Coin!',pickup:'Got the key',checkpoint:'Checkpoint',won:'You made it! Press R to play again, or pick another level.',lost:'Out of health. Press R to try again.'}[e.type];if(m){note=m;noteFor=e.type==='won'||e.type==='lost'?0:45}if(e.type==='respawn')snap=true}draw(snap)}
let was=performance.now(),owed=0;const loop=(now)=>{owed=Math.min(200,owed+now-was);was=now;while(owed>=1000/30){tick();owed-=1000/30}requestAnimationFrame(loop)};start();requestAnimationFrame(loop)})()</script></html>`);
console.log('Wrote games/sky/play.html');
