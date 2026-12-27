// Finds everywhere a player can get to in a 3D level.
//
// There is no map to follow, so this uses the game itself. It keeps a snapshot of
// every new spot where the player stands, then picks a snapshot, tries some moves
// from it, and keeps any new spots that turn up. (This idea is known as Go-Explore.)
import { makeRng, hash } from '../rng.js';
import { FRESH, plain, ASIDE } from './actions.js';

const PER_CELL = 3;
// What touching a hazard or checkpoint led to. hurt: a hit. shared: a hit while touching several. safe: nothing, on a player who was never hit.
// numb: nothing, long after an earlier hit. again: a hit, long after an earlier one.
// deaths: died with this as the last checkpoint. back: and woke up at it.
const TALLIES = ['hurt', 'shared', 'safe', 'numb', 'again', 'deaths', 'back'];

// Searches that run side by side tell each other what they found. They only do so at fixed points,
// after every few thousand moves, so that the result never depends on which one happened to be quicker.
class Team {
  won = false; coins = new Set();
  constructor(size) { this.size = size; this.news = []; this.waiting = []; }
  async meet(won, coins) {
    this.news.push([won, [...coins]]);
    if (this.news.length < this.size) await new Promise((go) => this.waiting.push(go)); else this.#share();
  }
  leave(won, coins) { this.size--; this.late ??= []; this.late.push([won, [...coins]]); if (this.size && this.news.length >= this.size) this.#share(); }
  #share() {
    for (const [won, coins] of [...this.news, ...(this.late ?? [])]) { this.won ||= won; for (const c of coins) this.coins.add(c); }
    this.news = []; this.late = [];
    for (const go of this.waiting.splice(0)) go();
  }
}
const MEET = 8000; // moves

// `open` makes a driver (see local.js). Every search gets its own.
export async function explore(open, { ticks, seed, tries = 3, together = 1 }) {
  if (together > 1) {
    // Once the searches have finished the level and got every coin between them, they can stop early.
    let team = new Team(together);
    const all = await Promise.all(Array.from({ length: together }, async (_, i) => search(await open(), { ticks, seed: i ? `${seed}+${i}` : seed, team })));
    const done = (x) => x.seen.won || x.seen.crash || x.endless;
    if (all.some(done)) return combine(all);
    // "Impossible" is a strong claim, so look much longer before making it. Half of the searches
    // carry on where they were, the others start again in case the first ones got stuck.
    team = Object.assign(new Team(together), { coins: new Set(all.flatMap((x) => [...x.gotCoins])) });
    const more = await Promise.all(all.map((x, i) => search(x.d, { ticks: ticks * 3, seed: `${seed}/more/${i}`, team, stopOnWin: true, head: i % 2 ? undefined : x.spots.filter((s) => s.snap !== undefined && s.node) })));
    return combine([...all, ...more]);
  }
  let best = await search(await open(), { ticks, seed });
  // "Impossible" is a strong claim, so look again from scratch, harder, before making it.
  const complete = (x) => x.seen.crash || (x.endless && x.gotCoins.size === x.coins.size) || (x.seen.won && x.gotCoins.size === x.coins.size);
  let used = best.used;
  for (let extra = 1; extra <= tries && !complete(best); extra++) {
    const next = await search(await open(), { ticks: ticks * 2, seed: `${seed}+${extra}` });
    used += next.used;
    for (const c of next.gotCoins) best.gotCoins.add(c);
    if (!best.seen.won && (next.seen.won || next.cells > best.cells)) { for (const c of best.gotCoins) next.gotCoins.add(c); best.d.close(); best = next; } else next.d.close();
  }
  best.used = used;
  return best;
}

// Different searches often find different things, so put together what they learned.
function combine(all) {
  all.sort((a, b) => !!b.seen.won - !!a.seen.won || b.cells - a.cells);
  const [best, ...rest] = all;
  // Jumps only another search knows. Its snapshots are in its own copy of the game, so remember which one.
  for (const y of rest) for (const [k, e] of y.edges) if (!best.edges.has(k)) { const samples = e.samples.slice(0, 8); for (const s of samples) s.spot.d = y.d; best.edges.set(k, { ...e, samples }); }
  best.links = all.flatMap((x) => [...x.edges.values()].map((e) => [e.from, e.to]));
  best.wakes = all.flatMap((x) => [...x.deaths].flatMap(([n, tos]) => [...tos].map((t) => [n, t])));
  for (const x of rest) {
    best.used += x.used;
    for (const c of x.gotCoins) best.gotCoins.add(c);
    for (const [k, v] of Object.entries(x.seen)) {
      if (k === 'marks') { for (const [id, m] of v) { const old = best.seen.marks.get(id); if (!old) best.seen.marks.set(id, m); else for (const n of TALLIES) { old[n] += m[n]; old.notes[n] ??= m.notes[n]; } } }
      else if (k === 'worth') { for (const [id, all] of v) { const m = best.seen.worth.get(id) ?? best.seen.worth.set(id, new Map()).get(id); for (const [amount, w] of all) { const old = m.get(amount); if (old) old.n += w.n; else m.set(amount, w); } } }
      else if (k === 'rests') { for (const [id, c] of v) { const old = best.seen.rests.get(id); if (!old) best.seen.rests.set(id, c); else { old.still += c.still; old.slide += c.slide; if (!old.note) { old.note = c.note; old.speed = c.speed; } } } }
      else if (k === 'endings') { for (const [by, note] of v) if (!(best.seen.endings.get(by)?.ticks <= note.ticks)) best.seen.endings.set(by, note); }
      else if (k === 'busy') { if (v && v.did > (best.seen.busy?.did ?? 0)) best.seen.busy = v; }
      else if (k === 'fall') { if (v && !(best.seen.fall?.ticks <= v.ticks)) best.seen.fall = v; }
      else if (v instanceof Map) { for (const [id, note] of v) { const old = best.seen[k].get(id); if (!old) best.seen[k].set(id, note); else if (old.n) old.n += note.n; } }
      else if (Array.isArray(v)) best.seen[k].push(...v);
      else if (k === 'safest') { if (v && (!best.seen.safest || v.hurts < best.seen.safest.hurts)) best.seen.safest = v; }
      else best.seen[k] ??= v;
    }
  }
  best.crowd = [...new Set(all.map((x) => x.d))];
  best.all = all;
  best.seen.wins.sort((a, b) => a.ticks - b.ticks);
  best.seen.won = best.seen.wins[0] ?? null;
  return best;
}

// after: a list of inputs from the start of the level. The search begins there instead.
// head: spots from an earlier search with the same driver, to carry on from.
// arrived: says whether standing here counts as a win, because the way on from there is known.
// aim: a place to try to get to.
// keyless: stay away from every key and switch.
// want: the id of an item. Getting it unharmed counts as a win.
export async function search(d, { ticks: budget, seed, team, after = [], stopOnWin = false, careful = false, race, head, arrived, aim, want, keyless = false }) {
  const { info } = d, rng = makeRng(hash(`${seed}/${info.level}/explore`));
  const T = info.tps / 30, len = (n) => Math.round(n * T); // lengths below are in 30ths of a second
  const coins = new Map(info.things.filter((t) => t.use === 'score').map((t) => [t.id, t]));
  const movers = new Set(info.boxes.filter((b) => b.moving).map((b) => b.id));
  const solids = info.boxes.filter((b) => b.solid && !b.moving);
  const hazards = (info.marks ?? []).filter((m) => m.use === 'hazard' && !m.moving), checkpoints = (info.marks ?? []).filter((m) => m.use === 'checkpoint' && !m.moving);
  const required = info.things.filter((t) => t.use === 'key' || t.use === 'switch');
  const hasKey = required.length > 0, latches = info.things.filter((t) => t.use === 'latch');

  const spots = [];                 // snapshots: { snap, parent, actions, on, node, paid, hadKey }
  const cells = new Map();          // "progress|x,y,z" -> { spots: [], tries }
  const cellList = [];
  const nodes = new Map();          // "progress|platform" -> { on, tries, spots }
  const edges = new Map();          // "from>to" -> { from, to, samples, n }
  const deaths = new Map();         // node -> Set of nodes you wake up on
  const seen = { crash: null, below: null, through: new Map(), inside: new Map(), quickHits: null, farm: null, won: null, noKeyWin: null, badRespawn: new Map(), badNumber: null, teleport: null, errors: new Map(), wins: [], safest: null, firstWin: null, marks: new Map(), rests: new Map(), busy: null, endings: new Map(), unhurt: new Map(), items: new Map(), worth: new Map(), fall: null, over: null, hover: null, bumps: [], hits: new Map(), wakes: new Map() };
  const afterlife = [];             // spots after a death, to see what dying resets
  const gotCoins = new Set(), speeds = new Map();
  const rich = { gains: 0, spots: [] }; // where the player stood with the most gained: enemies beaten and things opened
  // A wall that was broken or a door that was opened may lead on. Platforms that come back do not count.
  const ids = (off) => (off ? off.split(',').filter(Boolean) : []), first = new Set(ids(info.start.off)), temporary = new Set(), opened = new Map();
  function changes(off) { const now = ids(off); return [...now.filter((i) => !first.has(i)), ...[...first].filter((i) => !now.includes(i))]; }
  function gainsOf(t) {
    const off = t.off ?? '';
    if (!opened.has(off)) { if (opened.size > 5000) opened.clear(); opened.set(off, changes(off).filter((i) => !temporary.has(i)).length); }
    return (t.gains ?? 0) + opened.get(off);
  }
  function comesBack(id) {
    temporary.add(id); opened.clear();
    rich.gains = 0; rich.spots = [];
    for (const c of cellList) c.gains = 0;
    for (const s of spots) s.gains = gainsOf({ gains: s.beaten, off: s.off });
  }
  // Things to break with a special move, such as a slam. Hitting them by chance is rare.
  const alone = info.actions.map((n, i) => [n, i]).filter(([n]) => !n.includes('+') && n !== 'wait' && n !== 'jump' && !ASIDE.has(n) && !info.moves.some((m) => m.name === n)).map(([, i]) => i), hop = info.actions.indexOf('jump');
  const breakable = alone.length ? info.boxes.filter((b) => b.kind === 'crumble' && !b.moving).map((b) => ({ id: String(b.id), x: b.x + b.w / 2, y: b.y + b.h, z: b.z + b.d / 2, w: b.w / 2, n: 0 })) : [];
  let now = { calm: 1e9, flags: [] }; // ticks since the last hit, and the checkpoints touched so far
  function tally(m, what, note) {
    let c = seen.marks.get(m.id);
    if (!c) { c = { ...Object.fromEntries(TALLIES.map((n) => [n, 0])), notes: {} }; seen.marks.set(m.id, c); }
    c[what]++;
    c.notes[what] ??= note();
  }
  const touches = (m, p) => inside(m, p, info);
  const within = new Map(); // solid things the player is inside of right now
  const back = new Map(); // when each solid thing was last missing
  let used = 0, closest = null, revived = 0, wanted = [];

  // The places closest to something worth getting to, such as the goal or a coin.
  const nearest = new Map(); // target -> [[distance, cell]]
  function place(list, g, c, p) {
    const v = Math.hypot(p.x - g.x, (p.y - g.y) * 2, p.z - g.z);
    if (list.length >= 40 && v >= list.at(-1)[0]) return;
    list.push([v, c]); list.sort((a, b) => a[0] - b[0]);
    if (list.length > 40) list.pop();
  }
  function closeTo(g) {
    let list = nearest.get(g);
    if (!list) { nearest.set(g, list = []); for (const c of cellList) if (c.spots.length) place(list, g, c, c.spots[0]); }
    return list;
  }

  // Decide whether to remember where the player is. Snapshots are taken afterwards,
  // by playing the same inputs once more, since most moves lead nowhere new.
  function keep(t, tick, parent, actions, paid, hadKey, hurts, always) {
    if (t.hp <= 0 && info.start.hp > 0) return; // already dead
    const key = `${t.node.split('|')[0]}|${Math.floor(t.x)},${Math.floor(t.y * 2)},${Math.floor(t.z)}`;
    let c = cells.get(key);
    if (!c) { c = { key, spots: [], tries: 0, node: t.node, gains: gainsOf(t) }; cells.set(key, c); cellList.push(c); for (const [g, list] of nearest) place(list, g, c, t); }
    let n = nodes.get(t.node);
    if (!n) { n = { on: t.on, tries: 0, spots: [] }; nodes.set(t.node, n); }
    // A way to get here with fewer hits is always worth remembering. So is one with more enemies beaten,
    // because that may have opened something.
    const gains = gainsOf(t), cost = (s) => s.hurts * 1000 - (s.gains ?? 0);
    const worst = c.spots.reduce((a, b) => (cost(b) > cost(a) ? b : a), c.spots[0]), better = worst && hurts * 1000 - gains < cost(worst);
    if (c.gains < gains) { c.gains = gains; c.tries = 0; } // things may be different here now
    if (c.spots.length >= PER_CELL && !always && !better && rng.next() > 0.02) return;
    if (c.spots.length >= PER_CELL && !always && !better && hurts > worst.hurts) return;
    const spot = { hurts, id: spots.length, left: t.left, score: t.score, tick, parent, actions: actions.slice(), on: t.on, node: t.node, paid, hadKey, calm: now.calm, flags: now.flags, gains: gainsOf(t), beaten: t.gains ?? 0, off: t.off, hp: t.hp, x: t.x, y: t.y, z: t.z };
    spots.push(spot); wanted.push(spot);
    if (gains > rich.gains) { rich.gains = gains; rich.spots = []; }
    if (gains && gains === rich.gains) { if (rich.spots.length < 150) rich.spots.push(spot); else rich.spots[rng.int(150)] = spot; }
    if (always) afterlife.push(spot);
    if (c.spots.length < PER_CELL) c.spots.push(spot); else c.spots[better ? c.spots.indexOf(worst) : rng.int(PER_CELL)] = spot;
    if (n.spots.length < 40) n.spots.push(spot);
    const g = info.goal, far = g ? Math.hypot(t.x - g.x, t.y - g.y, t.z - g.z) : 0;
    if (!closest || far < closest.d) closest = { d: far, x: t.x, y: t.y, z: t.z, spot, on: t.on, goal: g };
  }
  // A jump off a wall, a second jump or a spring: the player is thrown up again without landing. Climbing a
  // shaft takes several of those in a row, so moments like that are worth going back to as well.
  const air = [], airCells = new Map();
  function keepInAir(t, before, tick, parent, actions, launch, since, paid, hadKey, hurts) {
    const key = `${t.node.split('|')[0]}|${Math.floor(t.x / 1.5)},${Math.floor(t.y)},${Math.floor(t.z / 1.5)}|${Math.sign(Math.round((t.x - before.x) * 20))},${Math.sign(Math.round((t.z - before.z) * 20))}`;
    let c = airCells.get(key);
    if (!c) { c = { spots: [], tries: 0 }; airCells.set(key, c); air.push(c); }
    if (c.spots.length >= 2 && !c.spots.some((s) => s.hurts > hurts)) return;
    const spot = { hurts, score: t.score, tick, parent, actions: actions.slice(), on: 0, node: launch.node, launch, since, paid, hadKey, calm: now.calm, flags: now.flags, gains: gainsOf(t), beaten: t.gains ?? 0, off: t.off, hp: t.hp, x: t.x, y: t.y, z: t.z };
    spot.vx = t.x - before.x; spot.vz = t.z - before.z;
    if (c.spots.length < 2) c.spots.push(spot); else c.spots[c.spots.findIndex((s) => s.hurts > hurts)] = spot;
    wanted.push(spot);
    if (launch.snap === undefined && !wanted.includes(launch)) wanted.push(launch); // later jumps from here are measured from there
  }
  // Jumping up between two walls takes many jumps in a row that all have to be on time. That never happens
  // by chance, so do it on purpose: see when the player gets to the wall, try a few moments to jump off again,
  // and carry on from the best one. Returns the inputs, or null if this does not lead up.
  const climbed = new Set(), spotOf = (p) => [p.x, p.y, p.z].map((v) => Math.floor(v / 3)).join();
  async function climb(s, vx, vz) {
    const can = info.moves.filter((m) => m.jump >= 0 && (m.x || m.z)), size = Math.hypot(vx, vz);
    if (size < 0.02 || can.length < 2) return null;
    const along = (m, x, z) => (m.x * x + m.z * z) / Math.hypot(m.x, m.z), best = (x, z) => can.reduce((a, b) => (along(b, x, z) > along(a, x, z) ? b : a));
    const run = async (from, acts, save) => { const out = await d.run(from, acts, save && { save: new Set([save]) }); used += out.ticks.length; return out; };
    const times = (a, n) => Array(Math.max(0, n)).fill(a);
    let at = s.snap, y = s.y, to = best(vx, vz), stuck = 0;
    const path = [];
    for (let k = 0; k < 60; k++) {
      let top = null;
      for (const m of [to, best(-to.x, -to.z)]) {
        const back = best(-m.x, -m.z), probe = (await run(at, times(m.jump, len(40)))).ticks;
        let most = 0, touch = -1;
        for (let i = 1; i < probe.length && touch < 0; i++) {
          if (probe[i].on || probe[i].events.length || probe[i].status !== 'playing') break;
          const v = along(m, probe[i].x - probe[i - 1].x, probe[i].z - probe[i - 1].z) * info.tps;
          if (most > 1 && v < 0.3) touch = i;
          most = Math.max(most, v);
        }
        if (touch < 0) continue;
        for (const later of [0, 2, 4, 7]) for (const dir of [back, m]) {
          const acts = [...times(m.jump, touch - 1), ...times(m.i, 2 + len(later)), ...times(dir.jump, 3), ...times(back.jump, len(5))], q = (await run(at, acts)).ticks;
          for (let i = touch + 1, rise = -9; i < q.length; i++) {
            if (q[i].on || q[i].events.some((e) => e.type === 'damage' || e.type === 'respawn')) break;
            const up = (q[i].y - q[i - 1].y) * info.tps;
            if (up > 2 && up - rise > 2.5 && i > touch + 1) { if (!top || q[i].y > top.y + 0.05) top = { y: q[i].y, acts: acts.slice(0, i + 1), next: back, p: q[i] }; break; }
            rise = up;
          }
        }
        if (top) break;
      }
      if (!top || (top.y < y + 0.1 && ++stuck > 1)) break;
      const kept = (await run(at, top.acts, top.acts.length)).saved.get(top.acts.length);
      if (kept === undefined) break;
      path.push(...top.acts);
      at = kept; y = top.y; to = top.next;
      climbed.add(spotOf(top.p));
    }
    if (process.env.GREMLIN_CLIMB) console.log('climb from', s.x.toFixed(1), s.y.toFixed(1), 'speed', (vx * info.tps).toFixed(1), 'to', y.toFixed(1), 'jumps', path.length);
    return path.length && y > s.y + 0.3 ? path : null;
  }

  // Many games let a dead player fly or fall through everything for a moment, before they come back.
  // Nothing that happens then is a problem. The game does not say so, but the buttons do nothing any more.
  const ways = [...info.moves].sort((a, b) => a.x - b.x || a.z - b.z), two = [ways[0], ways.at(-1)];
  let dying = 0, looks = 0, late = [];
  async function obeys(from, actions, n = len(14)) {
    const both = [];
    for (const m of two) {
      const q = (await d.run(from.snap, [...actions, ...Array(n).fill(m.i)])).ticks, end = q.findIndex((e, i) => i >= actions.length && (e.status !== 'playing' || e.events.some((v) => v.type === 'respawn')));
      used += q.length;
      both.push(q.slice(actions.length, end < 0 ? q.length : end));
    }
    const k = Math.min(both[0].length, both[1].length) - 1;
    return k >= 0 && Math.hypot(both[0][k].x - both[1][k].x, both[0][k].z - both[1][k].z) > 0.02;
  }
  async function howLongDead(from, actions) { // how long before coming back were the buttons dead already?
    looks++;
    let dead = 0;
    for (const k of [6, 12, 24, 45, 90].map(len)) {
      if (k >= actions.length || await obeys(from, actions.slice(0, actions.length - k), Math.min(k - 1, len(14)))) return dead && k;
      dead = k;
    }
    return dead;
  }
  // Write down what was seen during a run, except for what a dead player did.
  async function settle(from, done, back) {
    const list = late; late = [];
    if (back !== null && looks < 6) dying = Math.max(dying, await howLongDead(from, done.slice(0, back)));
    for (const { i, first, tell } of list) {
      if (back !== null) { if (i < back - dying) tell(); continue; }
      if (first?.() && done.length - i < info.tps * 3) {
        const some = done.slice(0, Math.max(0, i - len(6)));
        if (!await obeys(from, some)) {
          const q = (await d.run(from.snap, [...some, ...Array(info.tps * 5).fill(0)])).ticks;
          used += q.length;
          if (q.some((e) => e.status === 'lost' || e.events.some((v) => v.type === 'respawn'))) continue;
        }
      } else if (!first && dying && i >= done.length - dying) continue;
      tell();
    }
  }

  async function takeSnapshots(from, actions) {
    if (!wanted.length) return;
    const end = Math.max(...wanted.map((s) => s.tick)), r = await d.run(from, actions.slice(0, end), { save: new Set(wanted.map((s) => s.tick)) });
    used += r.ticks.length;
    for (const s of wanted) s.snap = r.saved.get(s.tick);
    // A moment that could not be saved is no use as a place to start from.
    const lost = new Set(wanted.filter((s) => s.snap === undefined));
    if (lost.size) for (const list of [spots, ...[...cells.values(), ...nodes.values(), ...air].map((c) => c.spots)]) for (let i = list.length - 1; i >= 0; i--) if (lost.has(list[i])) list.splice(i, 1);
    // A place where nothing is left to start from is forgotten, so that it can be found again.
    if (lost.size) for (let i = cellList.length - 1; i >= 0; i--) if (!cellList[i].spots.length) { cells.delete(cellList[i].key); cellList.splice(i, 1); }
    wanted = [];
  }

  // Let the player land before taking the first snapshot.
  if (head) {
    for (const s of head) {
      spots.push(s);
      const key = `${s.node.split('|')[0]}|${Math.floor(s.x)},${Math.floor(s.y * 2)},${Math.floor(s.z)}`;
      if (!cells.has(key)) { const c = { key, spots: [], tries: 0, node: s.node, gains: s.gains ?? 0 }; cells.set(key, c); cellList.push(c); }
      if (cells.get(key).spots.length < PER_CELL) cells.get(key).spots.push(s);
      if (!nodes.has(s.node)) nodes.set(s.node, { on: s.on, tries: 0, spots: [] });
      nodes.get(s.node).spots.push(s);
    }
  }
  // (Other engines cannot return exactly to the very first ticks, so wait a moment there.)
  if (d.loose && !head && after.length < 6) after = [...after, ...Array(6 - after.length).fill(0)];
  const intro = head ? { ticks: [] } : await d.run(0, after, { rest: info.start.on ? 0 : len(60) }), begin = intro.ticks.at(-1) ?? info.start;
  const waits = intro.ticks.map((_, i) => after[i] ?? 0);
  if (!head) keep(begin, waits.length, null, waits, [], false, 0);
  if (head) wanted = []; else if (waits.length) await takeSnapshots(0, waits); else { spots[0].snap = 0; wanted = []; }
  const home = spots[0].node;

  // Which cell next? Prefer ones tried less often, comparing a few at random.
  let heading = null;
  function choose() {
    let best = null;
    heading = null;
    if (air.length && rng.next() < 0.15) {
      let c = null;
      for (let i = 0; i < 6; i++) { const o = air[rng.next() < 0.4 ? Math.max(0, air.length - 1 - rng.int(20)) : rng.int(air.length)]; if (o.spots.length && (!c || o.tries < c.tries)) c = o; }
      if (c) { c.tries++; return c.spots[rng.int(c.spots.length)]; }
    }
    // Several bells to ring? From a place with some of them rung, go for the next one.
    if (latches.length && !aim && !keyless && !seen.won && rng.next() < 0.25) {
      let best = null;
      for (let i = 0; i < 30; i++) {
        const c = cellList[rng.int(cellList.length)], s = c.spots[0], left = s?.left?.split(',') ?? [], more = latches.filter((t) => left.includes(String(t.id)));
        if (!s || !more.length) continue;
        const t = more.reduce((a, b) => (Math.hypot(b.x - s.x, b.z - s.z) < Math.hypot(a.x - s.x, a.z - s.z) ? b : a)), v = 25 * more.length + Math.hypot(t.x - s.x, 2 * (t.y - s.y), t.z - s.z) + c.tries * 0.2;
        if (!best || v < best.v) best = { c, t, v };
      }
      if (best) { heading = best.t; best.c.tries++; nodes.get(best.c.node).tries++; return best.c.spots[rng.int(best.c.spots.length)]; }
    }
    // Now and then, head for the goal or a coin nobody has reached yet.
    if (rng.next() < (aim ? 0.6 : 0.3)) {
      const targets = aim ? [aim] : [...coins.values()].filter((c) => !gotCoins.has(c.id) && !team?.coins.has(c.id));
      if (!aim && info.goal && !seen.won) targets.push(info.goal);
      const whole = aim ? [] : breakable.filter((b) => b.n < 3);
      if (whole.length && rng.next() < 0.4) targets.splice(0, targets.length, ...whole);
      if (targets.length) {
        const g = heading = rng.pick(targets);
        if (rng.next() < 0.5) for (const [far, c] of closeTo(g)) { const v = far + c.tries * 0.2; if (c.spots.length && (!best || v < best.v)) best = { c, v }; }
        else        for (let i = 0; i < 20; i++) {
          const c = cellList[rng.int(cellList.length)], s = c.spots[0], v = Math.hypot(s.x - g.x, (s.y - g.y) * 2, s.z - g.z) + c.tries * 0.1;
          if (!best || v < best.v) best = { c, v };
        }
      }
    }
    // Places found lately are where new ground is, so they get extra turns.
    const span = !best && rng.next() < 0.35 ? Math.min(cellList.length, 30) : cellList.length;
    if (!best) for (let i = 0; i < 6; i++) {
      const c = cellList[cellList.length - 1 - rng.int(span)], v = c.tries + nodes.get(c.node).tries * 0.1;
      if (!best || v < best.v) best = { c, v };
    }
    if (afterlife.length && rng.next() < 0.04) return rng.pick(afterlife);
    if (rich.gains && rng.next() < 0.15) {
      let s = rng.pick(rich.spots);
      for (let i = 0; i < 5; i++) { const o = rng.pick(rich.spots), far = (q) => (heading ? Math.hypot(q.x - heading.x, q.z - heading.z) : 0) + (q.tried ?? 0); if (far(o) < far(s)) s = o; }
      s.tried = (s.tried ?? 0) + 1;
      return s;
    }
    best.c.tries++;
    nodes.get(best.c.node).tries++;
    return best.c.spots[rng.int(best.c.spots.length)];
  }

  // A few seconds of made-up input. Holding a direction and jumping is common.
  function plan(from) {
    if (heading?.w && Math.hypot(heading.x - from.x, heading.z - from.z) < heading.w + 3 && from.y > heading.y - 1 && from.y < heading.y + 8) {
      const out = [], push = (a, n) => { for (let i = len(n); i > 0; i--) out.push(a); }, dx = heading.x - from.x, dz = heading.z - from.z;
      const m = info.moves.reduce((a, b) => (b.x * dx + b.z * dz > a.x * dx + a.z * dz ? b : a)), act = rng.pick(alone);
      push(m.i, rng.int(3 + Math.round(Math.hypot(dx, dz) * 4)));
      if (hop >= 0 && rng.next() < 0.8) { push(hop, 2 + rng.int(12)); push(0, rng.int(8)); }
      push(act, 2 + rng.int(20)); push(0, 20 + rng.int(20));
      out[0] += FRESH;
      return out;
    }
    // Mostly wander, but when heading for something, mostly move that way.
    let ways = info.moves;
    if (heading && rng.next() < 0.7) {
      const x = heading.x - from.x, z = heading.z - from.z, size = Math.hypot(x, z) || 1;
      ways = info.moves.filter((m) => (m.x * x + m.z * z) / size > 0.6);
      if (!ways.length) ways = info.moves;
    }
    const steady = rng.next() < 0.35 ? rng.pick(ways) : null; // long runs in one direction
    const out = [], push = (a, n) => { for (let i = len(n); i > 0; i--) out.push(a); };
    const parts = 1 + rng.int(3);
    for (let i = 0; i < parts; i++) {
      const m = steady ?? rng.pick(ways), r = rng.next();
      if (m.acts?.length && rng.next() < 0.25) { // another button: on the ground, or in the middle of a jump
        const act = rng.pick(m.acts);
        push(m.i, rng.int(10));
        if (m.jump >= 0 && rng.next() < 0.65) { push(m.jump, 2 + rng.int(12)); push(m.i, rng.int(16)); }
        push(act, rng.next() < 0.7 ? 2 : 4 + rng.int(20)); push(m.i, 6 + rng.int(20));
      } else if (r < 0.12) push(0, movers.size && rng.next() < 0.15 ? 60 + rng.int(600) : 5 + rng.int(60)); // some platforms are slow
      else if (m.jump >= 0 && r < 0.18) push(m.jump, 20 + rng.int(60)); // some people just hold jump
      else if (m.jump >= 0 && r < 0.75) { push(m.i, rng.int(14)); push(m.jump, rng.next() < 0.5 ? 2 : 2 + rng.int(12)); push(m.i, 8 + rng.int(20)); } else push(m.i, 3 + rng.int(20));
    }
    if (!out.length) out.push(0);
    // In the middle of a jump, letting go of the button would cut it short, so just carry on there.
    if (from.vx === undefined) out[0] += FRESH;
    return out;
  }

  // A level without a goal is explored when there is nothing left to collect and no new place for a while.
  const endless = !info.goal && !stopOnWin && !(info.sees ?? []).some((s) => /^won/.test(s));
  let nextMeet = MEET, comebacks = 0, places = 0, newest = 0;
  while (used < budget && !seen.crash) {
    if (nodes.size > places) { places = nodes.size; newest = used; }
    if (endless && used > budget * 0.3 && used - newest > budget * 0.15 && gotCoins.size === coins.size) break;
    if (stopOnWin && seen.won && race) race.over = true;
    if ((stopOnWin && seen.won) || race?.over) break;
    if (team && used >= nextMeet) {
      nextMeet += MEET;
      await team.meet(!!seen.won, gotCoins);
      if (used > budget * 0.15 && team.won && team.coins.size === coins.size) break;
    }
    const from = choose(), wall = from.vx !== undefined && !climbed.has(spotOf(from)) && climbed.add(spotOf(from)) && await climb(from, from.vx, from.vz), todo = wall ? [...wall, ...plan(from)] : plan(from), r = await d.run(from.snap, todo, { rest: len(45) }), done = [];
    let before = from, node = from.node, launch = from.launch ?? from, launched = 0, lead = from.since ?? null, rise = 0, off = from.off ?? info.start.off;
    let paid = from.paid, hadKey = from.hadKey, lastHit = -1e9, lastBy = '', lastAmount, held = 0, on = from.on, hurts = from.hurts, still = 0, drift = 0, rose = 0, bump = null;
    now = { calm: from.calm ?? 1e9, flags: from.flags ?? [] };
    back.clear(); within.clear();
    const touching = new Map(); // hazard -> { calm, clean, left }
    used += r.ticks.length;
    for (const [message, at] of r.errors ?? []) {
      const key = `${message} ${at}`, last = r.ticks.at(-1);
      if (seen.errors.has(key)) seen.errors.get(key).n++; else seen.errors.set(key, { from, actions: r.ticks.map((_, i) => todo[i] ?? 0), x: last.x, y: last.y, z: last.z, message, at, n: 1 });
    }
    const stretch = (n) => { const a = done.slice(n); if (lead) return [...lead, ...a]; a[0] = plain(a[0]) + FRESH; return a; };
    if (r.crash) { seen.crash = { ...r.crash, from, actions: todo.slice(0, r.ticks.length + 1) }; break; }
    let dead = false, backAt = null; // when the player came back to life, or the game was over
    late = [];
    for (let i = 0; i < r.ticks.length; i++) {
      const p = r.ticks[i], a = plain(p.a), action = info.actions[a];
      done.push(i < todo.length ? todo[i] : 0);
      const note = () => ({ from, actions: done.slice(), x: p.x, y: p.y, z: p.z });
      let woke = null, died = false;
      for (const e of p.events) {
        if (e.type === 'respawn') woke = e;
        else if (e.type === 'damage') {
          if (dead) continue; // the same death
          died = true; hurts++;
          for (const [m, c] of touching) {
            // In a row of spikes, the ones that were touched first and did nothing are not the ones that hurt.
            tally(m, touching.size === 1 ? 'hurt' : c.alone > info.tps * 0.08 ? (c.clean && !c.old ? 'safe' : 'shared') : 'shared', note); if (!c.clean && c.calm > info.tps * 3.5) tally(m, 'again', note);
          }
          touching.clear();
          now.calm = 0;
          if (!seen.hits.has(e.by)) seen.hits.set(e.by, { n: 0, x: p.x, y: p.y, z: p.z, at: [] });
          const hit = seen.hits.get(e.by); hit.n++;
          if (hit.at.length < 12 && !hit.at.some((q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 4)) hit.at.push({ x: p.x, y: p.y, z: p.z });
          if (i - lastHit < info.tps / 2 && e.by === lastBy && e.amount === lastAmount && !seen.quickHits) seen.quickHits = { ...note(), by: e.by, gap: i - lastHit };
          lastHit = i; lastBy = e.by; lastAmount = e.amount; // a different amount means a different danger
        } else if (e.type === 'pickup') hadKey ||= e.item === 'key';
        if (e.source !== undefined && (e.type === 'taken' || e.type === 'score')) {
          if (!seen.items.has(e.source)) seen.items.set(e.source, note());
          if (!hurts || now.calm > info.tps * 4) { seen.unhurt.set(e.source, true); // a hit long before has nothing to do with this item
            if (e.source === want) seen.won = { ...note(), ticks: done.length, hurts }; }
        }
        if (e.type === 'taken') { gotCoins.add(e.source); worth(e, note); }
        else if (e.type === 'score') {
          if (paid.includes(e.source)) seen.farm ??= { ...note(), source: e.source };
          paid = [...paid, e.source]; gotCoins.add(e.source); worth(e, note);
        }
      }
      if (keyless && p.left !== info.start.left) break;
      if (dead && !woke && p.status === 'playing') { before = p; continue; }
      if (!seen.badNumber && ![p.x, p.y, p.z, p.hp].every(Number.isFinite)) seen.badNumber = note();
      if (p.y < info.bottom - 8 && !seen.below) { const n = note(); later(i, () => { seen.below ??= n; }, () => !seen.below); }

      if (p.status === 'won' && want !== undefined) break; // looking for something else
      if (p.status === 'won') {
        link(node, 'goal', launch, stretch(launched), hadKey);
        const w = note(); w.ticks = done.length; w.hurts = hurts;
        for (let s = from; s; s = s.parent) w.ticks += s.actions.length;
        seen.firstWin ??= used;
        if (!seen.won || w.ticks < seen.won.ticks) { seen.won = w; seen.wins.unshift(w); }
        if (!seen.safest || hurts < seen.safest.hurts) seen.safest = w;
        // Did it work without ever touching any of the keys, or any of the switches?
        const left = before.left?.split(',') ?? [], skipped = ['key', 'switch'].find((u) => required.some((t) => t.use === u) && required.every((t) => t.use !== u || left.includes(String(t.id))));
        if (skipped) seen.noKeyWin ??= { ...w, skipped };
        break;
      }
      if (careful && died) break;
      if (woke || p.status === 'lost') backAt = i;
      if (woke) {
        for (const m of touching.keys()) tally(m, touching.size > 1 ? 'shared' : 'hurt', note);
        const did = paid.length + (hadKey ? 1 : 0) + now.flags.length;
        if (did > (seen.busy?.did ?? 0)) seen.busy = { ...note(), did }; // died after doing the most
        const by = p.events.find((e) => e.type === 'damage')?.by || lastBy;
        if (by && !woke.fresh && (seen.endings.has(by) || seen.endings.size < 6)) { let ticks = done.length; for (let s = from; s; s = s.parent) ticks += s.actions.length; if (!(seen.endings.get(by)?.ticks <= ticks)) seen.endings.set(by, { ...note(), ticks }); }
        if (!woke.fresh) {
          const flag = checkpoints.find((c) => c.id === now.flags.at(-1));
          if (flag) { tally(flag, 'deaths', note); if (Math.hypot(p.x - flag.x - flag.w / 2, p.y - flag.y - flag.h / 2, p.z - flag.z - flag.d / 2) < 5) tally(flag, 'back', note); }
          else {
            let ticks = done.length;
            for (let s = from; s; s = s.parent) ticks += s.actions.length;
            if (!(seen.fall?.ticks <= ticks)) seen.fall = { ...note(), ticks };
          }
        }
        now.calm = 0;
        await wake(from, done, node, woke.at, note(), woke.fresh ? [] : paid, hadKey && !woke.fresh, hurts);
        break;
      }
      if (p.status !== 'playing') break;
      if (p.off) for (const id of p.off.split(',')) if (id) back.set(id, i);
      if (p.off !== off) {
        const now = changes(p.off);
        for (const id of changes(off)) if (!temporary.has(id) && !now.includes(id)) comesBack(id);
        for (const b of breakable) if (now.includes(b.id) && !ids(off).includes(b.id)) b.n++;
        off = p.off;
      }
      if (i % 2 === 0 || !p.on) checkSolids(before, p, note, i);
      now.calm++;
      if (info.fullHealth !== null && p.hp > info.fullHealth && !seen.over) seen.over = { ...note(), hp: p.hp };
      for (const c of checkpoints) if (!now.flags.includes(c.id) && touches(c, p)) now.flags = [...now.flags, c.id];
      for (const m of hazards) {
        const c = touching.get(m), within = touches(m, p);
        if (within && !c) touching.set(m, { calm: now.calm, clean: !hurts, since: i, alone: 0, old: i < 3 && touches(m, from) }); // old: the player was in there already
        else if (within) { c.left = undefined; if (touching.size === 1) c.alone++; }
        else if (c && c.left === undefined) c.left = i;
        // Out of it again for a moment, and nothing happened.
        else if (c && i - c.left > info.tps * 0.1) { touching.delete(m); if (c.left - c.since > 3 && !c.old && (c.clean || c.calm > info.tps * 3.5)) { const n = done.length, was = () => ({ from, actions: done.slice(0, n), x: p.x, y: p.y, z: p.z }); later(i, () => tally(m, c.clean ? 'safe' : 'numb', was)); } }
      }
      // Nothing in the air should move along at the same height for long. (Hanging still can be a ladder, or being out for a moment.)
      if (!p.on && Math.abs(p.y - before.y) < 0.002) { still++; drift += Math.hypot(p.x - before.x, p.z - before.z); } else still = drift = 0;
      // Going up and then at once at the same height for a while: the player hit a ceiling, and something keeps pushing. (habits.js looks closer.)
      if (still === 1 && Math.max(rise, rose) > 1) bump = { ...note(), i };
      else if (!still && bump) { const n = { ...bump, ticks: i - bump.i, d }; if (!p.on && p.y < before.y && n.ticks > info.tps * 0.08 && seen.bumps.length < 200) later(i, () => seen.bumps.push(n)); bump = null; }
      if (still > info.tps * 0.4 && drift > 1 && !seen.hover) { const n = { ...note(), far: 0 }; later(i, () => { seen.hover ??= n; }, () => !seen.hover); still = drift = 0; }

      // How fast can each direction go? Only steady running on still ground counts.
      const moved = Math.hypot(p.x - before.x, p.z - before.z);
      // (Being pushed out of something that appears around the player is less than the player's own width.)
      if (moved * T > 1 && moved > info.radius * 2.3 && !movers.has(before.on) && !seen.teleport && ![...seen.badRespawn.keys()].some((k) => { const [a, b, c] = String(k).split(', ').map(Number); return Math.hypot(p.x - a, p.y - b, p.z - c) < 1.8; })) { // (Being put back at the start once more is something else.)
        if (process.env.GREMLIN_TELE) console.error('TELE', info.level, p.x, p.y, 'from', before.x, before.y, 'wakes', [...seen.badRespawn.keys()].join(' ; '), 'i', i, 'parent', from.x, from.y, from.actions.length);
        const n = { ...note(), far: moved }; later(i, () => { seen.teleport ??= n; }, () => !seen.teleport); }
      held = i > 0 && plain(done[i - 1]) === a && p.on && p.on === before.on && !movers.has(p.on) ? held + 1 : 0;
      if (held > len(12) && !action.includes('jump')) {
        const v = moved * info.tps, s = speeds.get(action);
        if (!s) speeds.set(action, { all: [v], ...note() }); else if (s.all.length < 400) s.all.push(v);
      }

      if (p.on && arrived?.(p)) { seen.won = { ...note(), ticks: done.length, hurts }; break; }
      const up = (p.y - before.y) * info.tps;
      if (!p.on && !before.on && i > 1 && up > 2 && up - rise > 2.5) keepInAir(p, before, i + 1, from, done, launch, stretch(launched), paid, hadKey, hurts);
      rose = rise; rise = up;
      if (p.on) {
        if (p.node !== node) {
          link(node, p.node, launch, stretch(launched), hadKey);
          keep(p, i + 1, from, done, paid, hadKey, hurts);
          node = p.node; on = p.on;
          launched = done.length; lead = null;
          launch = { tick: launched, parent: from, actions: done.slice(), node, on, paid, hadKey, hurts, calm: now.calm, flags: now.flags, hp: p.hp, x: p.x, y: p.y, z: p.z };
        } else if (i % len(4) === 0 || i >= todo.length) keep(p, i + 1, from, done, paid, hadKey, hurts);
      }
      before = p;
      if (died && p.hp <= 0 && !dead) {
        // Many games wait a moment before the player comes back to life. Let go of everything and see where that is.
        if (comebacks++ > 30 && rng.next() > 0.15) break;
        const more = (await d.run(from.snap, [...done, ...Array(3 * info.tps).fill(0)])).ticks, up = more.findIndex((t, k) => k > i && t.events.some((e) => e.type === 'respawn'));
        used += more.length;
        if (up < 0) break;
        dead = true; todo.length = i + 1;
        r.ticks.splice(i + 1, Infinity, ...more.slice(i + 1, up + 1));
      }
    }
    if (late.length || backAt !== null && looks < 6) await settle(from, done, backAt);
    await takeSnapshots(from.snap, done);
  }
  team?.leave(!!seen.won, gotCoins);

  function worth({ source, amount }, note) {
    if (amount === undefined) return;
    const all = seen.worth.get(source) ?? seen.worth.set(source, new Map()).get(source), old = all.get(amount);
    if (old) old.n++; else all.set(amount, { ...note(), amount, n: 1 });
  }

  function link(a, b, spot, actions, hadKey) {
    if (a === b) return;
    const k = `${a}>${b}`;
    let e = edges.get(k);
    if (!e) { e = { from: a, to: b, samples: [], n: 0 }; edges.set(k, e); }
    e.n++;
    const s = { spot, actions, hadKey }, room = e.samples.length < 24;
    if (!room && rng.next() >= 24 / e.n) return;
    if (room) e.samples.push(s); else e.samples[rng.int(24)] = s;
    if (spot.snap === undefined && !wanted.includes(spot)) wanted.push(spot);
  }

  // The player died and came back. Where do they wake up, and is it safe to stand there?
  async function wake(from, done, node, at, note, paid, hadKey, hurts) {
    const isNew = !seen.badRespawn.has(at);
    if (!isNew && deaths.has(node) && (revived >= 40 || !paid.length) && rng.next() > 0.05) return;
    const idle = Array(isNew ? info.tps * 2 : len(45)).fill(0), r = await d.run(from.snap, [...done, ...idle]);
    used += r.ticks.length;
    const after = r.ticks.slice(done.length);
    if (isNew) seen.badRespawn.set(at, after.some((t) => t.events.some((e) => e.type === 'damage')) ? note : null);
    const up = after.findIndex((t) => t.on);
    drifts(at, after, up, from, done);
    if (up < 0 || after.slice(0, up).some((t) => t.status !== 'playing')) return;
    // Out of lives, a game often moves the player first and starts the level again a moment later.
    if (after.slice(0, up + 1).some((t) => t.events.some((e) => e.type === 'respawn' && e.fresh))) { paid = []; hadKey = false; }
    // If dying takes the points away too, there is nothing wrong with getting them again.
    if (after[up].score < Math.max(from.score ?? -Infinity, ...r.ticks.slice(0, done.length).map((t) => t.score))) paid = [];
    if (!deaths.has(node)) deaths.set(node, new Set());
    deaths.get(node).add(after[up].node);
    // Is anything different from a fresh start? Those cases are looked at more closely later.
    const w = world(after[up]);
    if (w !== world(info.start) && !seen.wakes.has(w) && seen.wakes.size < 200) seen.wakes.set(w, { from, actions: [...done, ...Array(up + 1).fill(0)] });
    // Carry on from here now and then, to see what dying resets.
    const somewhereNew = !nodes.has(after[up].node);
    if ((paid.length && revived < 40) || somewhereNew) {
      revived += !somewhereNew;
      const path = [...done, ...Array(up + 1).fill(0)];
      keep(after[up], path.length, from, path, paid, hadKey, hurts, true);
      const before = done.length; done.push(...Array(up + 1).fill(0));
      await takeSnapshots(from.snap, done);
      done.length = before;
    }
  }

  // After waking up, without any button held, the player should stand still.
  function drifts(at, after, up, from, done) {
    const t = after.slice(up), n = t.findIndex((q, i) => q.on !== t[0].on || q.events.length > 0 && i > 0), steady = (n < 0 ? t : t.slice(0, n)).slice(len(9));
    if (up < 0 || movers.has(t[0].on) || steady.length < len(8)) return;
    const v = steady.slice(1).map((q, i) => Math.hypot(q.x - steady[i].x, q.z - steady[i].z) * info.tps), k = `${at}|${t[0].on}`;
    const c = seen.rests.get(k) ?? seen.rests.set(k, { still: 0, slide: 0, note: null, speed: 0 }).get(k);
    if (Math.max(...v) < 0.05) c.still++;
    else if (Math.min(...v) > 0.4) { c.slide++; const ticks = up + len(9) + steady.length, q = after[ticks - 1]; if (!c.note) { c.speed = Math.min(...v); c.note = { from, actions: [...done, ...Array(ticks).fill(0)], x: q.x, y: q.y, z: q.z }; } }
  }

  // Did the player pass through something solid, or end up inside it?
  // (A platform that crumbled may come back around a player who is just falling past.)
  function later(i, tell, first) { late.push({ i, tell, first }); }
  function note2(map, b, note, i, more) {
    const n = map.has(b.id) ? null : { ...note(), kind: b.kind, n: 0, ...more };
    later(i, () => { if (!map.has(b.id) && n) map.set(b.id, n); if (map.has(b.id)) map.get(b.id).n++; }, () => !map.has(b.id));
  }
  function checkSolids(before, p, note, i) {
    // Round bodies slip down at an edge before their middle is past it.
    const r = info.round ? -0.05 : info.radius * 0.6, tall = info.height, off = p.off ? p.off.split(',') : [];
    for (const b of solids) {
      if (p.x < b.x - r || p.x > b.x + b.w + r || p.z < b.z - r || p.z > b.z + b.d + r || off.includes(String(b.id)) || i - (back.get(String(b.id)) ?? -1e9) < info.tps) continue;
      const top = b.y + b.h, over = (q) => q.x > b.x - r && q.x < b.x + b.w + r && q.z > b.z - r && q.z < b.z + b.d + r;
      if (!b.thin && p.y < top - 0.15 && p.y + tall > b.y + 0.15 && p.x > b.x + 0.05 && p.x < b.x + b.w - 0.05 && p.z > b.z + 0.05 && p.z < b.z + b.d - 0.05) {
        // Being pushed out again at once is fine, so only staying inside counts.
        const since = within.get(b.id);
        within.set(b.id, since && i - since.last < 4 ? { ...since, last: i } : { from: i, last: i });
        const s = within.get(b.id);
        if (s.last - s.from >= info.tps * 0.3 && !s.told) { s.told = true; note2(seen.inside, b, note, i); }
      }
      if (over(before) && before.y >= top - 0.01 && p.y < top - 0.05) {
        note2(seen.through, b, note, i, { top });
      }
    }
  }

  return { d, home, spots, endless, nodes, edges, deaths, seen, coins, gotCoins, speeds, closest, used, cells: cells.size, hasKey };
}

export const world = (t) => `${t.node.split('|')[0]}|${t.left}|${t.off}`;

// The full list of inputs from the start of the level to the end of a note.
// Is the player at p really inside this hazard or checkpoint, and not just at its edge?
export function inside(m, p, info) {
  const reach = info.radius;
  return Math.min(p.x + reach, m.x + m.w) - Math.max(p.x - reach, m.x) > 0.15 && Math.min(p.y + info.height, m.y + m.h) - Math.max(p.y, m.y) > 0.15 && (info.flat || Math.min(p.z + reach, m.z + m.d) - Math.max(p.z - reach, m.z) > 0.15);
}

export function fullPath(note) {
  const parts = [note.actions];
  for (let s = note.from; s; s = s.parent) parts.push(s.actions);
  return parts.reverse().flat();
}
