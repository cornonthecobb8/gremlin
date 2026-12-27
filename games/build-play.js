// Builds a play.html for each game: keyboard controls, one file, just double-click it.
import fs from 'node:fs';
import { dangerCells } from '../src/nav.js';

const GAMES = [
  { dir: 'dungeon', files: ['engine.js', 'dungeon.js'], make: "makeDungeon({name:'dungeon',rules,levels})", title: 'Dungeon test game', size: 36, help: 'Pick any level. This version has ten problems planted in it.' },
  { dir: 'roguelike', files: ['engine.js', 'roguelike.js'], make: "makeRoguelike({name:'roguelike',rules})", title: 'Roguelike test game', size: 30, help: 'Reach the blue exit on each floor and beat the warlock on floor 5. You pick one relic of three per floor. Shop items show their price; walk onto one to buy it.',
    about: { blade: 'hits harder', gloves: 'attacks faster', lens: 'every third hit is double', plate: 'takes less damage', heart: '4 more health', fang: 'heals 1 for every 2 kills', thorns: 'hurts whoever hits you', purse: 'double gold' } },
];

for (const g of GAMES) {
  const dir = new URL(`./${g.dir}/`, import.meta.url);
  const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8').replace(/^import .*$/gm, '').replace(/^export default (.*);$/gm, '').replace(/^export /gm, '');
  fs.writeFileSync(new URL('play.html', dir), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${g.title}</title><style>
body{margin:0;background:#141816;color:#e8ece9;font:16px/1.5 system-ui,sans-serif}main{max-width:960px;margin:auto;padding:24px 16px}h1{font-size:1.4rem;margin:0 0 8px}canvas{display:block;max-width:100%;border-radius:6px;margin:12px 0}
select,button{font:inherit;color:inherit;background:#1d2320;border:1px solid #4a534e;border-radius:6px;padding:6px 10px}p{margin:8px 0;color:#b5c0ba}#s,#n{color:#e8ece9;min-height:1.5em}</style>
<main><h1>${g.title}</h1><span id="pick"><label>Level <select id="l"></select></label> </span><button id="r">New game (R)</button><canvas id="c"></canvas><p id="s"></p><p id="n" aria-live="polite"></p>
<p>Move: arrow keys or WASD. Attack the way you are facing: Space. Drink a potion: E. Red tiles are about to be hit, so step out of them.</p><p>${g.help}</p></main>
<script>(()=>{${g.files.map(read).join('\n')}
const dangerCells=${dangerCells};
const game=${g.make},ABOUT=${JSON.stringify(g.about ?? {})},S=${g.size};const $=(i)=>document.getElementById(i),g=$('c').getContext('2d'),held=[];let s,note='';
for(const k of game.levels)$('l').add(new Option(k+'. '+game.levelNames[k],k));if(game.levels.length<2)$('pick').hidden=true;
const start=()=>{s=game.create({level:$('l').value,seed:Date.now()|0});note='';const m=game.map(s);$('c').width=m[0].length*S;$('c').height=m.length*S;draw()};
const KEY={ArrowUp:'up',w:'up',ArrowRight:'right',d:'right',ArrowDown:'down',s:'down',ArrowLeft:'left',a:'left',' ':'attack',e:'potion'};let tap=null;
const keyOf=(e)=>KEY[e.key.length===1?e.key.toLowerCase():e.key];
onkeydown=(e)=>{if(e.ctrlKey||e.metaKey||e.altKey)return;if(e.key.toLowerCase()==='r')return start();const a=keyOf(e);if(!a)return;e.preventDefault();$('l').blur();if(!held.includes(a)){held.unshift(a);tap=a}};onkeyup=(e)=>{const i=held.indexOf(keyOf(e));if(i>=0)held.splice(i,1)};onblur=()=>{held.length=0};
$('l').onchange=start;$('r').onclick=()=>{$('r').blur();start()};
function draw(){const o=game.observe(s),p=o.player,sq=(x,y,c,k=0)=>{g.fillStyle=c;g.fillRect(x*S+k,y*S+k,S-2*k,S-2*k)};g.fillStyle='#0b0d0c';g.fillRect(0,0,$('c').width,$('c').height);
game.map(s).forEach((r,y)=>r.forEach((t,x)=>t!=='void'&&sq(x,y,{wall:'#4a534e',goal:'#5aa9e6',door:'#a06a3a',gate:'#a06a3a',ledge:'#7d6bb0'}[t]||'#232a26')));
for(const t of o.things)if(t.danger)for(const [a,b] of dangerCells(t))sq(a,b,'rgba(229,83,75,.45)');
g.textAlign='center';g.textBaseline='middle';for(const t of o.things){const foe=t.role==='enemy';sq(t.x,t.y,foe?'#e5534b':t.price?'#d9c27a':t.use==='gear'?'#c58af0':'#f2b84b',foe?3:5);g.fillStyle='#111';g.font='bold '+(S/3|0)+'px system-ui';g.fillText(t.price?t.price+'g':t.kind.slice(0,3),(t.x+.5)*S,(t.y+.5)*S);if(foe&&t.hp<t.maxHp){g.fillStyle='#111';g.fillRect(t.x*S+4,t.y*S+S-7,S-8,4);g.fillStyle='#8be08b';g.fillRect(t.x*S+4,t.y*S+S-7,(S-8)*t.hp/t.maxHp,4)}}
sq(p.x,p.y,'#4cc38a',4);const [fx,fy]=[[0,-1],[1,0],[0,1],[-1,0]][p.facing];g.fillStyle='#0b0d0c';g.fillRect((p.x+.5+fx*.25)*S-4,(p.y+.5+fy*.25)*S-4,8,8);
$('s').textContent=(o.floor?'Floor '+o.floor+' · ':'')+'Health '+p.hp+'/'+p.maxHp+' · potions '+p.heals+(p.gold!==undefined?' · gold '+p.gold:' · score '+o.score)+(p.gear.length?' · '+p.gear.join(', '):'')+(s.player.keys?' · key':'');
const close=o.things.filter(t=>t.role==='pickup'&&(ABOUT[t.kind]||t.price)&&Math.abs(t.x-p.x)+Math.abs(t.y-p.y)<=2);
$('n').textContent=note||close.map(t=>t.kind+(t.price?' ('+t.price+' gold)':'')+(ABOUT[t.kind]?': '+ABOUT[t.kind]:'')).join(' · ')}
setInterval(()=>{if(s.status!=='playing')return;const a=held[0]??tap??'wait';tap=null;try{game.step(s,a)}catch(e){s.status='crashed';note='THE GAME CRASHED: '+e.message}if(s.status==='won')note='You made it! Press R for a new game.';if(s.status==='lost')note='You died. Press R to try again.';draw()},100);start()})()</script></html>`);
  console.log(`Wrote games/${g.dir}/play.html`);
}
