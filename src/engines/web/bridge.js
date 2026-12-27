// Runs one web game in memory and answers Gremlin's questions about it. The protocol is in docs/ENGINES.md.
// Started by launch.js:  node bridge.js <port> <setup file>   or, to see what a game is made of:  node bridge.js scout <setup file>
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const [, , port, file] = process.argv, setup = JSON.parse(fs.readFileSync(file, 'utf8')), exit = process.exit.bind(process), write = process.stdout.write.bind(process.stdout), complain = console.error.bind(console), debug = !!process.env.GREMLIN_DEBUG;
const page_ = path.resolve(setup.project, setup.page ?? 'index.html');
const { openPage } = await import('./page.js'), { Survey, IS, sizeOf } = await import('./survey.js'), { World } = await import('./world.js');
const tps = setup.tps ?? 60, fps = setup.fps ?? tps, round = (x) => Math.round(x * 1e4) / 1e4, r2 = (x) => Math.round(x * 100) / 100, last = (k) => /([\w$]+)(\[\d+\])*$/.exec(k)?.[1] ?? k;

let page, v, w, link;
const say = (what) => link.write(`${JSON.stringify(what)}\n`);

async function begin() {
  page = await openPage(page_, { width: setup.window?.[0], height: setup.window?.[1], draw: setup.draw });
  v = new Survey(page, setup, { tps, fps });
  await page.settled();
  page.waiting.normal = page.waiting.count; // some promises are never kept, such as "the player clicked"
  if (page.S.noDrawing) throw new Error(`This game draws with "${page.S.noDrawing}". Gremlin only knows games that draw with "2d" on a canvas.`);
  await v.tick(2);
  const c = await v.begin();
  if (!c) throw new Error(`Gremlin could not find the player, or could not start the game.${page.errors.length ? ` The page reported: ${page.errors[0].join(' ')}.` : ''} Set "player" to where it is in the code, such as "game.player", "keys" to the buttons, and "start" to the keys that start the game, such as ["Enter"].`);
  v.info = await v.levels(c.at);
  return c;
}

async function scout() {
  const c = await begin();
  v.player = c.player; v.level = null;
  w = new World(v, c.at); w.player = c.player; await w.study();
  const text = page.sources.join('\n'), free = (k) => ![v.left, v.right, w.jump].includes(k), keys = { left: v.left, right: v.right, ...(w.jump && { jump: w.jump }) };
  // Which other keys make a difference to where the player goes?
  const track = async (from, held) => v.attempt(from, async () => { const out = []; for (let i = 0; i < 40; i++) { v.press(i > 3 && i < 30 ? held : held.slice(0, 1)); await v.tick(); const f = w.feet(); if (!f) return null; out.push(f); } return out; });
  const extra = [], far = (a, b) => (a && b ? Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]))) : 0), seen = [];
  const names = { Shift: /shift/i, x: /KeyX|['"`]x['"`]|\b88\b/i, z: /KeyZ|['"`]z['"`]|\b90\b/i, c: /KeyC|['"`]c['"`]|\b67\b/i, k: /KeyK|['"`]k['"`]|\b75\b/i, j: /KeyJ|['"`]j['"`]|\b74\b/i, e: /KeyE|['"`]e['"`]|\b69\b/i, f: /KeyF|['"`]f['"`]|\b70\b/i, Space: /space|['"`] ['"`]|\b32\b/i, ArrowDown: /arrowdown|\b40\b/i, s: /KeyS|['"`]s['"`]|\b83\b/i, ArrowUp: /arrowup|\b38\b/i, w: /KeyW|['"`]w['"`]|\b87\b/i };
  if (w.calm) {
    const base = [await track(w.rest, [v.right]), await track(w.air, [v.right])], hop = w.jump && await track(w.rest, [v.right, w.jump]);
    for (const [k, re] of Object.entries(names)) if (free(k) && re.test(text)) {
      const a = await track(w.rest, [v.right, k]), b = await track(w.air, [v.right, k]);
      if (Math.max(far(a, base[0]), far(b, base[1])) < 0.3 * w.unit || hop && far(a, hop) < 0.1 * w.unit) continue; // nothing, or the same as jumping
      if (seen.some(([p, q]) => far(a, p) < 0.1 * w.unit && far(b, q) < 0.1 * w.unit)) continue;
      seen.push([a, b]);
      extra.push(k);
    }
  }
  if (/ladder|climb|rope|vine/i.test(text)) for (const [d, l] of [['up', ['ArrowUp', 'w']], ['down', ['ArrowDown', 's']]]) { const k = l.find((q) => q !== w.jump && names[q].test(text)); if (k) { keys[d] = k; const i = extra.indexOf(k); if (i >= 0) extra.splice(i, 1); } }
  if (extra.length) keys.extra = extra.slice(0, 2);
  // Is there a pause button? Then the player hangs in the air until it is pressed again.
  if (w.calm && /paus/i.test(text)) for (const k of ['p', 'Escape', 'Enter', 'Tab'].filter((q) => free(q) && !extra.includes(q))) {
    const works = await v.attempt(w.air, async () => {
      const tap = async () => { v.press([k]); await v.tick(3); v.press([]); await v.tick(3); }, place = () => w.feet()?.join(), moves = async () => { const a = place(); await v.tick(5); const b = place(); return !!a && !!b && a !== b; };
      if (!await moves()) return false;
      await tap(); const there = place(); if (!there || await moves()) return false;
      await tap(); await v.tick(3); return !!place() && place() !== there;
    });
    if (works) { keys.pause = k; break; }
  }
  write(`GREMLIN ${JSON.stringify({ keys, levels: v.info.count, reach: !!v.info.open || v.info.count === 1, waits: !!page.waiting.lost })}\n`);
}

// ---- one level ----
const G = { boxes: [], things: [], marks: [] }; // what Gremlin follows
let own, first, home0, lowest, U, names, base, moment0, delay = 0, goalRect, signals = [], losing = [], homes = [];
const read = {}, known = new WeakMap();

async function openLevel(n) {
  const c = await begin();
  let at = c.at;
  v.player = c.player; v.level = n - 1;
  if (v.info.count > 1) {
    if (!v.info.open) throw new Error(`Gremlin found ${v.info.count} levels but no way to go to level ${n}. Set "load" to the code that does it, with n for the number of the level, such as "startLevel(n)".`);
    v.load(at); v.info.open(n); await page.settled(); await v.tick(1);
    const from = v.save(), q = await v.control(v.left, v.right, from, [0, 10, 20, 30, 45, 60, 80, 100, 120, 150, 200, 300]);
    if (!q) throw new Error(`Gremlin opened level ${n}, but the player does not react to ${v.left} and ${v.right} there.`);
    at = q.at; v.player = q.player;
    delay = q.waited; // how long it takes before the player can move
  }
  moment0 = at;
  w = new World(v, at);
  const bad = await w.study();
  if (bad) throw new Error(bad);
  if (!w.solids.length) throw new Error('Gremlin found the player, but nothing solid. Set "solid" to the list of platforms, such as "level.platforms".');
  v.load(moment0); page.errors.length = 0;
  U = w.unit; names = w.names;
  base = new Map([...names].map(([k, get]) => [k, get()]));
  first = v.info.first ?? 0; own = v.info.index === undefined ? undefined : names.get(v.info.index)?.();
  home0 = w.feet();
  lineUp();
  lowest = Math.max(...G.boxes.map((e) => e.start[1] + e.start[3]));
  await learn();
}

const X = (x) => x / U, Y = (y) => -y / U, X0 = (x) => x * U, Y0 = (y) => -y * U;
const boxOf = (r) => ({ x: round(X(r[0])), y: round(Y(r[1] + r[3])), z: -0.5, w: round(r[2] / U), h: round(r[3] / U), d: 1 });
function lineUp() { // gives everything a number
  const entry = (b, more) => { const e = { b, now: b.cell ? null : b.o, home: b.home, moving: !!b.moves, start: b.rect(), ...more }; if (!b.cell && !known.has(b.o)) known.set(b.o, []); if (!b.cell) known.get(b.o).push(e); return e; };
  for (const b of w.solids) { const kind = b.moves ? 'mover' : b.crumbles || b.soft ? 'crumble' : b.door || b.cell && w.tiles.doors.has(b.q) || IS.goal.test(b.kind) === false && /door|gate/i.test(b.kind) ? 'door' : 'ground'; const e = entry(b, { flag: b.flag }); G.boxes.push(e); Object.assign(e, { id: G.boxes.length, kind, ...boxOf(e.start) }); }
  for (const t of w.things) { const e = entry(t.b, { use: t.use, kind: t.kind, flag: t.flag }); G.things.push(e); Object.assign(e, { id: G.things.length, counts: t.counts }); }
  for (const m of w.marks) { const e = entry(m.b, { use: m.use, kind: m.kind }); G.marks.push(e); Object.assign(e, { id: G.marks.length, ...boxOf(e.start) }); e.flag = G.things.find((t) => t.b === m.b)?.flag ?? null; }
  if (w.goal) { const e = entry(w.goal.b, { goal: true }); goalRect = e; }
  const all = [...G.boxes, ...G.things, ...G.marks, ...goalRect ? [goalRect] : []], by = new Map();
  for (const e of all) if (e.home) { const k = e.b.group; if (!by.has(k)) by.set(k, { home: e.home, list: [] }); by.get(k).list.push(e); }
  homes = [...by.values()];
  for (const h of homes) { h.size = (h.home() ?? []).length; h.order = (h.home() ?? []).map((o) => known.get(o) ?? null); }
  G.single = all.filter((e) => !e.home && !e.b.cell);
}

// Some games make every object anew when the player dies. Find out which is which again.
function sync() {
  for (const h of homes) {
    const now = h.home();
    if (!Array.isArray(now)) { for (const e of h.list) e.now = null; continue; }
    for (const e of h.list) e.there = false;
    for (let i = 0; i < now.length; i++) {
      const o = now[i];
      if (o === null || typeof o !== 'object') continue;
      let es = known.get(o);
      if (es === undefined) {
        // A list that was made again is usually in the same order. Otherwise go by where things begin.
        es = now.length === h.size && h.order[i] || null;
        if (!es) { const r = w.rect(o, h.list[0].b.extra); if (r) { const e = h.list.filter((q) => !now.includes(q.now) && Math.hypot(q.start[0] - r[0], q.start[1] - r[1]) < 0.7 * U).sort((a, b) => Math.hypot(a.start[0] - r[0], a.start[1] - r[1]) - Math.hypot(b.start[0] - r[0], b.start[1] - r[1]))[0]; if (e) es = known.get(e.now) ?? [e]; } }
        known.set(o, es);
      }
      if (es) for (const e of es) if (e.home) { e.now = o; e.there = true; }
    }
    for (const e of h.list) if (!e.there) e.now = null;
  }
  for (const e of G.single) { const o = e.b.get(); if (o !== e.now) e.now = o && typeof o === 'object' ? o : null; }
}
const rectOf = (e) => (e.b.cell ? e.start : e.now ? w.rect(e.now, e.b.extra) : null);
const gone = (e) => {
  if (e.b.cell) return w.cell(w.tiles.g, ...e.b.cell) !== e.b.q;
  if (!e.now) return true;
  return !!e.flag && e.now[e.flag[0]] !== e.flag[1];
};
const missing = (e) => { if (gone(e)) return true; if (e.moving || e.b.cell) return false; const r = rectOf(e); return !r || Math.hypot(r[0] - e.start[0], r[1] - e.start[1]) > 0.3 * U; };

async function learn() { // where the game keeps health, score and so on, and how a level ends
  const code = (k) => (setup[k] === undefined ? null : page.evaluator(String(setup[k]))), pick = (re) => { const me = Object.keys(w.me()).find((k) => re.test(k) && Number.isFinite(w.me()[k])); if (me) return [`${v.player.path}.${me}`, () => w.me()?.[me]]; const l = [...names].filter(([k, get]) => re.test(last(k)) && Number.isFinite(get()) && !/max|start|initial|total/i.test(last(k))).sort((a, b) => a[0].length - b[0].length)[0]; return l ?? null; };
  const mine = (k, re) => { const f = code(k); if (f) return [String(setup[k]), () => { try { return f(); } catch { return undefined; } }]; return re ? pick(re) : null; };
  read.health = mine('health', /^_?(hp|health|hearts?|hit_?points|energy|cur(rent)?_?(hp|health))$/i);
  read.lives = mine('lives', /^_?(lives|life|lives_?left|num_?lives|player_?lives|tries)$/i);
  read.score = mine('score');
  if (!read.score) { // whatever goes up when an item is taken
    const up = G.things.filter((t) => t.use === 'score').flatMap((t) => t.counts ?? []).filter((c) => typeof c.to === 'number' && typeof c.from === 'number' && c.to > c.from).map((c) => c.k), rank = (k) => (/score|point/i.test(last(k)) ? 0 : /coin|gem|count|collect|total|star/i.test(last(k)) ? 1 : 2);
    const k = [...new Set(up)].sort((a, b) => rank(a) - rank(b) || a.length - b.length)[0];
    if (k) read.score = [k, k.startsWith('player.') ? () => w.me()?.[k.slice(7)] : names.get(k) ?? (() => 0)];
  }
  read.won = mine('won'); read.lost = mine('lost'); read.progress = mine('progress');
  // If the goal only works after collecting things, every one of them is a step forward.
  const needed = G.things.filter((t) => t.use !== 'key' && w.goal?.needs?.includes(t.b.group));
  if (!read.progress && needed.length) read.progress = ['collected things', () => `c${needed.filter(gone).length}`];
  const top = /^_?(max|full|start)_?(imum)?_?(hp|health|hearts?|energy|hit_?points)$|^(hp|health|hearts?)_?max$/i, me = w.me();
  for (const [o, name] of [[me, v.player.path], [me.constructor === Object ? null : me.constructor, me.constructor.name]]) for (const k of o ? Object.keys(o) : []) if (top.test(k) && Number.isFinite(o[k])) read.max ??= o[k];
  for (const [k, get] of names) if (top.test(last(k)) && Number.isFinite(get())) read.max ??= get();
  if (read.max !== undefined && read.health && read.health[1]() > read.max) read.max = undefined;
  // What touching the goal changes, besides numbers that count something.
  const got = w.goal?.got?.changed ?? [];
  signals = got.filter((c) => (typeof c.to === 'boolean' || typeof c.to === 'string' && c.to.length < 40) && names.has(c.k) && /win|won|vict|clear|compl|finish|done|run|play|act|state|mode|phase|screen|status|scene|level|end/i.test(c.k)).map((c) => [names.get(c.k), c.to, c.from]);
  losing = [...names].filter(([k, get]) => IS.off.test(last(k)) || /^(is_?)?(game_?over|lost|over|defeat(ed)?)$/i.test(last(k)) || typeof get() === 'string' && /state|mode|phase|screen|status|scene/i.test(last(k)));
  // Does the game stop after dying, until a key is pressed?
  const mood = () => [...[...names].map(([k, get]) => [k, get]), ...Object.keys(w.me() ?? {}).map((k) => [`player.${k}`, () => w.me()?.[k]])].filter(([k]) => /dead|death|dying|die|alive|respawn|state|mode|phase|gone|lost|kill/i.test(last(k)));
  const low = w.deep ?? Math.max(...G.boxes.map((e) => e.start[1] + e.start[3])) + 1.5 * w.body[1];
  await v.attempt(w.air, async () => {
    const a = new Map([...names].map(([k, get]) => [k, get()])), f = w.feet(), moods = mood().map(([k, get]) => ({ get, a: get(), changed: -1, back: -1 })).filter((q) => ['boolean', 'string', 'number'].includes(typeof q.a));
    w.put(f[0], low);
    for (let i = 0; i < 300; i++) {
      await v.tick();
      const g = w.feet();
      for (const q of moods) { const now = q.get(); if (q.changed < 0) { if (now !== q.a) q.changed = i; } else if (now === q.a && q.back < 0) q.back = i; }
      if (g && g[1] < low - 2 * w.body[1]) { read.dying = moods.filter((q) => q.changed >= 0 && q.changed < i && q.back === i).map((q) => [q.get, q.a]); return; }
    }
    for (const [k, get] of names) { const q = get(); if (q !== a.get(k) && (typeof q === 'string' && /state|mode|phase|screen|status|scene/i.test(last(k)) || q === true && /dead|over|lost|fail|die/i.test(last(k)))) read.stuck = [...read.stuck ?? [], [get, q]]; }
  });
  // What does it look like when all lives are lost?
  if (value('lives', 0) > 0 && value('lives', 0) <= 20) await v.attempt(w.air, async () => {
    let before = null;
    for (let i = 0; i < 6000; i++) {
      const f = w.feet();
      if (i % 120 === 0 && f) { before = new Map([...names].map(([k, get]) => [k, get()])); w.put(f[0], low); }
      await v.tick();
      if (value('lives', 0) > 0) continue;
      await v.tick(30);
      if (value('lives', 0) <= 0) read.over = [...names].map(([k, get]) => [get, get(), k]).filter(([, q, k]) => q !== before.get(k) && (q === true || typeof q === 'string') && (IS.off.test(last(k)) || /state|mode|phase|screen|status|scene|over|lost|lose|fail/i.test(last(k))));
      return;
    }
  });
  v.load(moment0); page.errors.length = 0;
}
const value = (k, otherwise) => { const q = read[k]?.[1](); return q === undefined || q === null || Number.isNaN(q) ? otherwise : typeof q === 'boolean' ? Number(q) : q; };

// ---- looking ----
// This belongs to the moment, so it is saved together with the game.
const M = () => page.S.gremlin;
function standing(f, before) {
  const [bw] = w.body, dy = before ? f[1] - before[1] : 0, vy = w.speed();
  let best = 0, gap = Infinity;
  for (const e of G.boxes) {
    const r = e.moving || !e.b.cell ? rectOf(e) : e.start;
    if (!r || f[0] + bw / 2 <= r[0] + 1e-6 || f[0] - bw / 2 >= r[0] + r[2] - 1e-6) continue;
    const d = Math.abs(f[1] - r[1]);
    if (d > (e.moving ? 0.3 : 0.1) * U || d >= gap || gone(e) || e.b.soft && Math.abs(dy) > 0.01 * U) continue;
    best = e.id; gap = d;
  }
  if (!best) return 0;
  // On the way up past an edge is not standing.
  if (vy !== null ? vy < -1e-6 && dy < -1e-6 && !G.boxes[best - 1].moving : dy < -0.02 * U) return 0;
  return best;
}
const overlaps = (r, f) => { const [bw, bh] = w.body; return !!r && f[0] + bw / 2 > r[0] && f[0] - bw / 2 < r[0] + r[2] && f[1] > r[1] && f[1] - bh < r[1] + r[3]; };
function nearest(at) {
  let best = 'something', d = 4 * U;
  for (const e of G.marks) { if (e.use !== 'hazard' || gone(e)) continue; const r = rectOf(e); if (!r) continue; const [bw, bh] = w.body, q = Math.hypot(Math.max(r[0] - at[0] - bw / 2, at[0] - bw / 2 - r[0] - r[2], 0), Math.max(r[1] - at[1], at[1] - bh - r[1] - r[3], 0)); if (q < d) { d = q; best = e.kind; } }
  return best;
}
function status(f) {
  const m = M();
  if (read.won && value('won', 0)) return 'won';
  {
    if (own !== undefined) { const i = names.get(v.info.index)(); if (i !== own && i !== undefined && i !== null) return i > own || m.age - m.touched < 5 * tps && m.touched >= 0 ? 'won' : 'lost'; }
    if (f && goalRect) { if (overlaps(goalRect.b.cell ? goalRect.start : rectOf(goalRect), f)) m.touched = m.age; }
    if (m.touched >= 0 && !read.won) { if (signals.some(([get, to]) => get() === to)) return 'won'; if (!signals.length && own === undefined && !w.goal?.locked && m.touched === m.age) return 'won'; }
  }
  if (read.lost) return value('lost', 0) ? 'lost' : 'playing';
  for (const [k, get] of losing) { const q = get(); if (q !== base.get(k) && (q === true || typeof q === 'string' && IS.lost.test(q))) return 'lost'; }
  if (read.stuck?.some(([get, q]) => get() === q)) return 'lost';
  if (read.over?.length) return read.over.some(([get, q]) => get() === q) ? 'lost' : 'playing';
  if (read.lives && value('lives', 1) <= 0 && base.get(read.lives[0]) > 0) return 'lost';
  return 'playing';
}
// The player is somewhere else all of a sudden. That is a new life if it was in danger, or if it is back at the start or at a
// checkpoint. Otherwise something flung the player there.
function revived(f, before) {
  const near = (r, at, far) => !!r && at[0] > r[0] - far && at[0] < r[0] + r[2] + far && at[1] > r[1] - far && at[1] < r[1] + r[3] + w.body[1] + far;
  if (before[1] > lowest || Math.hypot(f[0] - home0[0], f[1] - home0[1]) < U) return true;
  return G.marks.some((e) => e.use === 'hazard' ? near(rectOf(e), before, 0.5 * U) : e.use === 'checkpoint' && near(e.start, f, 2 * U));
}
function look() {
  const m = M();
  m.age++;
  sync();
  const f = w.feet(), before = m.at;
  let away = '', took = '';
  for (const e of G.boxes) if (missing(e)) away += `${e.id},`;
  for (const e of G.things) if (gone(e)) took += `${e.id},`;
  const s = status(f);
  if (!f) return [round(X(before[0])), round(Y(before[1])), 0, 0, m.hp, 0, took, 'lost', 0, '', '', away];
  const hp = read.dying?.some(([get, a]) => get() !== a) && s === 'playing' ? 0 : value('health', 1), lives = value('lives', 0), woke = s === 'playing' && Math.hypot(f[0] - before[0], f[1] - before[1]) > 2.5 * U && (hp !== m.hp || lives !== m.lives || revived(f, before)) ? 1 : 0, by = hp < m.hp || lives < m.lives || woke ? nearest(before) : '';
  const out = [round(X(f[0])), round(Y(f[1])), 0, s === 'playing' ? standing(f, before) : 0, hp, value('score', 0), took, s, woke, read.progress ? String(value('progress', '')) : '', by, away];
  m.at = f; m.hp = hp; m.lives = lives;
  return out;
}

// ---- filming ----
let screen = null, near = null; // how the world is drawn: [scale, x, y] on the screen. near: the last answer
const mainCanvas = () => w.canvas;
// Finds the platforms among the things that were drawn. Maps are full of equal tiles, so many answers look alike. The right
// one fits best, shows the player, and is close to the one before.
function camera(ops) {
  const cv = mainCanvas(), f = w.feet(), drawn = ops.filter((o) => o[0] !== 'text' && o[7] === cv && o[3] > 3 && o[4] > 3 && o[1] < cv.width && o[2] < cv.height && o[1] + o[3] > 0 && o[2] + o[4] > 0), t = w.tiles;
  if (!f || !drawn.length) return null;
  let best = null;
  for (const s of screen ? [screen[0]] : [...new Set([1, ...w.scales()])].filter((q) => q === 1 || U * q > 6)) {
    const rects = [];
    for (const e of G.boxes) if (!e.b.cell) { const r = rectOf(e); if (r) rects.push(r); if (rects.length > 300) break; }
    if (t) { const [cx, cy] = [f[0] / t.T, (f[1] - t.top) / t.T], [nx, ny] = [Math.ceil(cv.width / s / t.T), Math.ceil(cv.height / s / t.T)]; for (let r = Math.max(0, Math.floor(cy - ny)); r <= cy + ny; r++) for (let c = Math.max(0, Math.floor(cx - nx)); c <= cx + nx; c++) { const k = w.cell(t.g, r, c); if (k !== undefined && !t.air.has(k)) rects.push(w.place(r, c)); } }
    const sizes = new Set(rects.map((r) => `${Math.round(r[2] * s)} ${Math.round(r[3] * s)}`)), like = drawn.filter((o) => sizes.has(`${Math.round(o[3])} ${Math.round(o[4])}`)), some = like.length <= 40 ? like : Array.from({ length: 40 }, (_, i) => like[Math.floor((i * (like.length - 1)) / 39)]);
    const vote = (close) => {
      const votes = new Map();
      for (const [, x, y, ow, oh] of some) for (const r of rects) {
        const dx = x - r[0] * s, dy = y - r[1] * s;
        if (close && (Math.abs(dx - close[1]) > 40 || Math.abs(dy - close[2]) > 40) || Math.abs(r[2] * s - ow) > 1.5 || Math.abs(r[3] * s - oh) > 1.5) continue;
        const px = f[0] * s + dx, py = (f[1] - w.body[1] / 2) * s + dy; // the player has to be in the picture, or almost
        if (px < -0.1 * cv.width || px > 1.1 * cv.width || py < -0.25 * cv.height || py > 1.25 * cv.height) continue;
        const k = `${Math.round(dx / 2)},${Math.round(dy / 2)}`, q = votes.get(k) ?? { n: 0, x: dx, y: dy, off: Math.hypot(px - cv.width / 2, py - cv.height / 2) };
        q.n++; votes.set(k, q);
      }
      const list = [...votes.values()].sort((p, q) => q.n - p.n || p.off - q.off);
      if (!list.length) return null;
      if (!t || list.length < 2) return { ...list[0], s };
      // Several fit about as well: one tile further, most of a floor still lies on the floor. In the right one, every tile of
      // the kinds that are drawn like this has been drawn.
      const spots = new Set(like.map((o) => `${Math.round(o[1] / 2)},${Math.round(o[2] / 2)}`)), size = t.T * s;
      for (const q of list.slice(0, 12)) {
        const kinds = new Map();
        for (let r = Math.max(0, Math.ceil((-q.y / s - t.top) / t.T)); t.top * s + (r + 1) * size + q.y <= cv.height; r++) for (let c = Math.max(0, Math.ceil(-q.x / s / t.T)); (c + 1) * size + q.x <= cv.width; c++) {
          const k = w.cell(t.g, r, c);
          if (k === undefined) { if (!t.g.get()?.[r]) break; if (c > 4000) break; continue; }
          if (t.air.has(k)) continue;
          const n = kinds.get(k) ?? [0, 0], x = c * size + q.x, y = t.top * s + r * size + q.y;
          n[1]++; if ([0, -1, 1].some((i) => [0, -1, 1].some((j) => spots.has(`${Math.round((x + i) / 2)},${Math.round((y + j) / 2)}`)))) n[0]++;
          kinds.set(k, n);
        }
        const seen = [...kinds.values()].filter((n) => n[0]);
        q.fit = seen.reduce((p, n) => p + n[0], 0) / Math.max(1, seen.reduce((p, n) => p + n[1], 0));
      }
      const top = list.slice(0, 12).filter((q) => q.n >= 0.7 * list[0].n).sort((p, q) => q.fit * q.n - p.fit * p.n)[0];
      return { ...top, s };
    };
    let got = near && near[0] === s ? vote(near) : null;
    if (!got || got.n < 0.6 * some.length) got = vote(null);
    if (got && (!best || got.n > best.n) && got.n >= Math.min(2, rects.length)) best = got;
  }
  return best ? (near = [best.s, best.x, best.y]) : null;
}
function words(ops) { // everything the page says: on the canvas, and in the page around it
  const out = [], seen = {};
  for (const [what, x, y, , , , text, c] of ops) if (what === 'text' && c.isConnected && x > -20 && y > -20 && x < c.width + 20 && y < c.height + 20) { const key = text.replace(/[\d.,:%/]+/g, '#').trim().slice(0, 30); seen[key] = (seen[key] ?? 0) + 1; out.push([`canvas ${key} ${seen[key]}`, text]); }
  const hidden = (e) => { for (; e?.style; e = e.parentNode) if (e.hidden || e.style.display === 'none' || e.style.visibility === 'hidden' || e.style.opacity === '0' || e.classList.contains('hidden') || e.classList.contains('hide')) return true; return false; };
  for (const e of page.document.body.all()) if (e.localName !== 'script' && e.localName !== 'style' && e.childNodes.some((n) => n.nodeType === 3 && n.data.trim()) && !hidden(e)) out.push([e.id || `${e.localName} ${out.length}`, e.childNodes.filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim()]);
  return out.slice(0, 60);
}
function film(ops, looks) {
  const out = [];
  for (const [list, plus] of [[G.boxes, 0], [G.marks, 10000]]) for (const e of list) {
    if (!e.moving || gone(e)) continue;
    const r = rectOf(e);
    if (!r) continue;
    const b = boxOf(r), row = [plus + e.id, r2(b.x), r2(b.y), r2(b.z)];
    if (Math.abs(b.w - e.w) + Math.abs(b.h - e.h) > 0.05) row.push(r2(b.w), r2(b.h), 1);
    out.push(row);
  }
  if (!ops) return out; // only where things are, which is a lot faster
  out.push([-2, words(ops).slice(0, 20)]);
  const c = camera(ops);
  if (c) { screen ??= c; const [s, x, y] = c, cv = mainCanvas(), l = -x / s, t = -y / s; out.push([-4, r2(X(l)), r2(Y(t + cv.height / s)), r2(X(l + cv.width / s)), r2(Y(t))]); }
  if (looks) out.push([-3, looks.map((id) => { // everything drawn where it is
    const e = id > 10000 ? G.marks[id - 10001] : G.boxes[id - 1], r = e && rectOf(e);
    if (!r || !c) return [id, 0];
    const [s, x, y] = c, l = r[0] * s + x, t = r[1] * s + y, R = l + r[2] * s, B = t + r[3] * s;
    let h = 0;
    for (const [what, ox, oy, ow, oh, style] of ops) if (what !== 'text' && ox < R && ox + ow > l && oy < B && oy + oh > t && ow * oh < 40 * (R - l + 4) * (B - t + 4)) for (const q of `#${what} ${Math.round(ox - l)} ${Math.round(oy - t)} ${Math.round(ow)} ${Math.round(oh)} ${style}`) h = (Math.imul(h, 31) + q.charCodeAt(0)) | 0;
    return [id, h];
  })]);
  return out;
}

// ---- answering ----
const snaps = [null];
const buttons = setup.buttons ?? [];
function goTo(i) { page.memory.load(i ? snaps[i] : moment0); }
async function step(film) { // one tick
  if (film) page.record(true);
  await v.tick();
  return film ? page.record(false) : null;
}
const spread = (acts) => { const out = []; for (const [a, n] of acts) for (let i = 0; i < n; i++) out.push(a >= 1000 && i ? a - 1000 : a); return out; };
let borrowed = null; // the buttons of one experiment
const hold = (a) => { if (a >= 1000) v.press([]); v.press((borrowed ?? buttons)[a % 1000]); };

// ---- experiments: watch any value, change things on purpose, describe everything. All in the page's own coordinates. ----
const plainly = (q, deep = 0) => {
  if (q === undefined || q === null) return null;
  if (typeof q === 'number') return Number.isFinite(q) ? Math.round(q * 1000) / 1000 : String(q);
  if (typeof q !== 'object') return typeof q === 'function' ? `function ${q.name}` : q;
  if (Array.isArray(q)) return deep > 1 ? `${q.length} items` : [...q.slice(0, 12).map((x) => plainly(x, deep + 1)), ...(q.length > 12 ? [`... ${q.length} in total`] : [])];
  if (page.isHost(q)) return q.constructor?.name ?? 'object';
  return deep > 1 ? `{${Object.keys(q).slice(0, 8).join(', ')}}` : Object.fromEntries(Object.entries(q).slice(0, 25).map(([k, x]) => [k, plainly(x, deep + 1)]));
};
let sceneNow = '';
const eye = (text) => {
  if (text === '@feet') return () => w.feet()?.map((q) => plainly(q)) ?? null;
  if (text === '@scene') return () => sceneNow;
  if (text === '@timeScale') return () => 1;
  let get; try { get = page.evaluator(text); } catch (e) { return () => `?? ${e.message}`; }
  return () => { try { return plainly(get()); } catch (e) { return `?? ${e.message}`; } };
};
function poke({ place, set, call }) {
  if (place) { w.put(place[0], place[1]); M().at = w.feet(); }
  for (const [k, value] of Object.entries(set ?? {})) page.evaluator(`${k} = ${typeof value === 'string' && value[0] === '=' ? value.slice(1) : JSON.stringify(value)}`)();
  for (const c of call ?? []) page.evaluator(c)();
}
function describe() {
  const out = [], put = (path, name, at, rest) => out.push({ path, name, at: [...at.map((q) => plainly(q)), 0], ...rest }), box = (e) => ({ min: [plainly(X0(e.x)), plainly(Y0(e.y + e.h)), 0], max: [plainly(X0(e.x + e.w)), plainly(Y0(e.y)), 0] });
  for (const e of G.boxes) { const b = box(e); put(`solid ${e.id}`, `solid ${e.kind}`, [b.min[0], b.min[1]], { shapes: [{ type: e.b.soft ? 'one way' : 'solid', ...b }], more: `${e.b.group.trim()}${e.moving ? ', moves' : ''}` }); }
  // Dangers and the like that are only part of the map, such as a row of spikes.
  for (const e of G.marks) if (!e.moving) put(`map: ${e.kind} ${e.id}`, `${e.kind} (${e.use})`, [box(e).min[0], box(e).min[1]], { shapes: [{ type: 'from the map', trigger: true, ...box(e) }] });
  const me = w.me(), f = w.feet();
  for (const q of v.bodies().slice(0, 1500)) {
    const p = q.o === me ? null : [q.o.x ?? q.o.pos?.x ?? q.o.position?.x, q.o.y ?? q.o.pos?.y ?? q.o.position?.y], size = sizeOf(q.o), values = Object.fromEntries(Object.entries(q.o).filter(([k, x]) => !['x', 'y'].includes(k) && typeof x !== 'function').map(([k, x]) => [k, plainly(x, 1)]));
    if (!p) { put(q.path, last(q.path), f, { player: true, scripts: [{ script: q.o.constructor?.name === 'Object' ? '' : q.o.constructor?.name ?? '', values }], shapes: [{ type: 'player', min: [plainly(f[0] - w.body[0] / 2), plainly(f[1] - w.body[1]), 0], max: [plainly(f[0] + w.body[0] / 2), plainly(f[1]), 0] }] }); continue; }
    if (!p.every(Number.isFinite)) continue;
    const min = size && [p[0] - size.ax * size.w, p[1] - size.ay * size.h];
    put(q.path, last(q.path), p, { scripts: [{ script: q.o.constructor?.name === 'Object' ? '' : q.o.constructor?.name ?? '', values }], ...(size && { shapes: [{ type: 'from its size', trigger: true, min: [...min.map((x) => plainly(x)), 0], max: [plainly(min[0] + size.w), plainly(min[1] + size.h), 0] }] }) });
  }
  put('(variables)', 'variables of the game', [0, 0], { scripts: [{ script: '', values: Object.fromEntries([...v.scalars()].slice(0, 200).map(([k, get]) => [k, plainly(get())])) }] });
  return out;
}
const errors = () => { const seen = new Set(), out = page.errors.filter(([m, at]) => { const k = m + at; if (seen.has(k)) return false; seen.add(k); return true; }); page.errors.length = 0; return out.map(([m, at]) => [m, at]); };

async function run(q) {
  goTo(q.from); page.errors.length = 0;
  const acts = spread(q.acts), ticks = [], saved = {}, loose = [];
  let over = false;
  for (let i = 0; !over && (i < acts.length || i < acts.length + (q.rest ?? 0) && ticks.at(-1)?.[3] === 0); i++) {
    if (i < acts.length) hold(acts[i]); else v.press([]);
    const ops = await step(q.film && !q.places), t = look();
    if (q.film) t.push(film(ops, q.looks));
    ticks.push(t);
    if (q.save?.[i + 1]) { const s = v.save(); snaps.push(s); saved[i + 1] = snaps.length - 1; if (!s.whole) loose.push(snaps.length - 1); }
    over = t[7] !== 'playing';
  }
  return { ticks, saved, loose, errors: errors() };
}
const keyOf = (t) => { let k = ''; for (const e of G.things) if (e.use === 'key' && `,${t[6]}`.includes(`,${e.id},`)) k += `k${e.id}`; return t[9] + k; };
async function attempt(q, to) {
  goTo(q.from);
  const acts = spread(q.acts), skip = q.skip ?? 0;
  let hp = M().hp;
  for (let i = 0; i < acts.length; i++) {
    hold(acts[i]); await step();
    const t = look();
    if (i < skip) { if (t[7] !== 'playing') return 0; } else if (t[7] === 'won') return to === 'goal' ? 1 : 0; else if (t[7] !== 'playing' || t[8] || t[4] < hp) return 0; else if (t[3] && `${keyOf(t)}|${t[3]}` === to) return 1;
    hp = t[4];
  }
  return 0;
}
async function diary(q) {
  goTo(0); page.errors.length = 0; borrowed = q.buttons ?? null; sceneNow = setup.scene;
  const eyes = (q.watch ?? []).map(eye), watched = [], mistakes = [], shots = new Set(q.shots ?? []), pictures = []; let trouble = null;
  const acts = spread(q.acts), notes = [], steps = [], signs = [], levelNow = () => { const i = own === undefined ? null : names.get(v.info.index)(); return i === null || i === undefined ? setup.scene : `level ${i - first + 1}`; };
  let loads = 0, scene = setup.scene, noted = '', ended = false, repeat = false, over = 0, since = 0, wait = -1, tries = 0;
  const ways = [v.way, ['keys', 'Enter'], ['keys', 'Space'], ['keys', 'r'], ...page.document.documentElement.all().filter((e) => e.localName === 'button').map((e) => ['click', e])].filter((x) => x.length);
  // Somebody has to press a button on some screens. That takes time too, so it is part of the ticks.
  let i = 0, early = false; const pressing = [], goOn = ways.filter((x) => x !== v.way && x[0] === 'keys' && x[1] !== 'r');
  const go = async (way) => { if (way[0] !== 'keys') return v.go(way); for (const k of way.slice(1)) pressing.push([k], [k], [k], ...Array(20).fill([])); };
  for (; i < acts.length; i++) {
    for (const [t, change] of q.pokes ?? []) if (t === i) try { poke(change); } catch (e) { trouble ??= `${e.message} (in ${JSON.stringify(change)})`; }
    if (pressing.length) { const before = status(w.feet()); v.press(pressing.shift()); sync(); early = before !== 'playing' && status(w.feet()) === 'playing'; } // the next level may open at once, before the tick
    else hold(acts[i]);
    const shot = shots.has(i + 1), ops = await step(shot || q.signs && i - since > 40 && i - since < 47);
    sync();
    const s = status(w.feet()), i2 = levelNow();
    M().age++;
    for (const [m, at] of page.errors.splice(0)) if (mistakes.length < 50) mistakes.push([m, at, i + 1]);
    let again = false, to = i2 !== scene && scene !== 'game over' && scene !== 'the end' ? i2 : s === 'lost' ? 'game over' : s === 'won' ? 'the end' : i2;
    if (to !== i2) {
      if (++over === 1) tries = 0;
      if (to === 'game over') { if (over > 60 && over % 40 === 0 && tries < ways.length) await go(ways[tries++]); }
      else if (scene !== 'the end' && own !== undefined && over < 2.5 * tps) { to = scene; if (over > 45 && over % 40 === 0 && tries < goOn.length) await go(goOn[tries++]); } // the next level may be about to open
      ended ||= to === 'the end' || s === 'won';
    } else { // the goal was reached, and now the player is somewhere else in the same level
      const f = w.feet();
      if (ended && s === 'playing' && i2 === scene && f && Math.hypot(f[0] - home0[0], f[1] - home0[1]) < U) again = true;
      if (s !== 'won') ended = false;
      over = 0; pressing.length = 0;
    }
    if (again) repeat = true;
    if ((to !== scene || again) && wait < 0) { if (/^level|^game over$|^the end$/.test(to)) wait = /^level/.test(to) ? delay + (early ? 0 : 1) : 0; /* as long after loading as in openLevel */ }
    if (wait >= 0 && wait-- === 0) { wait = -1; if (to !== scene || again || repeat) { repeat = false; loads++; scene = to; since = i; M().touched = -1; own_(to); } }
    const note = [scene, loads, read.health ? value('health', null) : null, read.lives ? value('lives', null) : null, value('score', null)], text = JSON.stringify(note);
    if (text !== noted) { notes.push([i + 1, ...note]); noted = text; }
    if (shot) { // what was drawn, and where the player is on the canvas
      const file = `${q.album}/${String(i + 1).padStart(5, '0')}.json`, f = w.feet(), c = f && ops && camera(ops), on = (x, y) => (c ? [r2(x * c[0] + c[1]), r2(y * c[0] + c[2])] : null);
      if (c) screen ??= c;
      fs.writeFileSync(file, JSON.stringify(page.frame_())); pictures.push([i + 1, file, f && on(f[0], f[1]), f && on(f[0], f[1] - w.body[1])]);
    }
    if (eyes.length) { sceneNow = scene; watched.push(eyes.map((e) => e())); }
    if (q.signs && i - since === 45) signs.push([loads, words(ops ?? [])]);
    if (q.follow && loads > 0) { const f = w.feet(); if (f && s === 'playing') steps.push([i + 1, r2(X(f[0])), r2(Y(f[1])), 0]); }
    if (q.stop && scene !== setup.scene && i > notes.at(-1)[0] + 20) break;
  }
  own = home; borrowed = null;
  const seen = new Set();
  return { diary: notes, ticks: i, steps, signs, errors: mistakes.filter(([m, at]) => !seen.has(m + at) && seen.add(m + at)), watched, trouble, pictures, described: q.describe ? describe() : null, unit: U };
}
let home;
const own_ = (to) => { const n = /^level (-?\d+)$/.exec(to); if (n && home !== undefined) own = Number(n[1]) - 1 + first; }; // while it follows the game into another level

if (port === 'scout') { try { await scout(); } catch (e) { write(`GREMLIN ${JSON.stringify({ error: e.message })}\n`); if (debug) complain(e.stack); } exit(0); }

link = net.connect(Number(port), '127.0.0.1');
link.setNoDelay(true); link.setEncoding('utf8');
link.on('error', () => exit(0)); link.on('close', () => exit(0));
const queue = []; let text = '', busy = false;
link.on('data', (d) => { text += d; for (let i; (i = text.indexOf('\n')) >= 0; text = text.slice(i + 1)) queue.push(JSON.parse(text.slice(0, i))); serve(); });
let ready = false;
async function serve() {
  if (busy || !ready) return;
  busy = true;
  while (queue.length) {
    const q = queue.shift();
    try {
      if (q.do === 'quit') exit(0);
      else if (q.do === 'run') say({ ok: await run(q) });
      else if (q.do === 'tries') { const out = []; for (const l of q.list) out.push(await attempt(l, q.to)); say({ ok: out }); } else if (q.do === 'diary') say({ ok: await diary(q) });
    } catch (e) { complain(`GREMLIN BUG: ${e.stack}`); say({ error: `Gremlin's own mistake: ${e.message}` }); }
  }
  busy = false;
}
try {
  await openLevel(Number(/\d+$/.exec(setup.scene)?.[0] ?? 1));
  home = own;
  const f = w.feet(), info = {
    tps, flat: true, unit: U, down: true, round: false, radius: round(w.body[0] / 2 / U), height: round(w.body[1] / U), goal: null, level: setup.scene, player: v.player.path, maxHealth: read.max ?? null,
    boxes: G.boxes.map((e) => ({ id: e.id, key: `${e.b.group.trim()} ${e.id}`, kind: e.kind, exact: !e.b.soft && !(e.b.cell && e.kind === 'door'), thin: !!e.b.thin, moving: e.moving, solid: true, x: e.x, y: e.y, z: e.z, w: e.w, h: e.h, d: e.d })),
    things: G.things.map((e) => ({ id: e.id, use: e.use, kind: e.kind, x: round(X(e.start[0] + e.start[2] / 2)), y: round(Y(e.start[1] + e.start[3] / 2)), z: 0 })),
    marks: G.marks.map((e) => ({ id: e.id, use: e.use, kind: e.kind, moving: e.moving, x: e.x, y: e.y, z: e.z, w: e.w, h: e.h, d: e.d })),
    sees: ['health', 'score', 'lives', 'won', 'lost', 'progress'].filter((k) => read[k]).map((k) => `${k}: ${read[k][0]}`),
  };
  info.bottom = Math.min(...info.boxes.map((b) => b.y)) - 12;
  if (goalRect) { const r = goalRect.start; info.goal = { x: round(X(r[0] + r[2] / 2)), y: round(Y(r[1] + r[3] / 2)), z: 0 }; }
  page.S.gremlin = { age: 0, at: f, hp: value('health', 1), lives: value('lives', 0), touched: -1 };
  moment0 = v.save(); snaps[0] = moment0;
  const t = look(); t[8] = 0; goTo(0);
  info.start = t;
  say({ info });
  ready = true; serve();
} catch (e) { if (debug) complain(e.stack); say({ error: e.message }); }
