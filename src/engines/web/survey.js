// Finds out what everything in a game is, by trying it. Names say little: one game's coins are another game's
// "cheese". But the game can be put back to any moment, so Gremlin just puts the player on top of each thing
// and looks: does it hold the player, hurt, disappear, or open the next level?
import { RECORD, SELF } from './memory.js';

// (The page takes away what Node has and browsers do not, so remember these.)
export const tell = process.env.GREMLIN_DEBUG === 'web' ? console.error.bind(console) : null;

const KEYS = { Space: [' ', 'Space', 32], Enter: ['Enter', 'Enter', 13], Shift: ['Shift', 'ShiftLeft', 16], Control: ['Control', 'ControlLeft', 17], Escape: ['Escape', 'Escape', 27], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowDown: ['ArrowDown', 'ArrowDown', 40] };
export const keyOf = (name) => {
  const k = KEYS[name] ?? KEYS[{ ' ': 'Space', left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', space: 'Space', shift: 'Shift', enter: 'Enter', ctrl: 'Control' }[name]] ?? (/^(Key[A-Z]|[a-z])$/i.test(name) ? [name.at(-1).toLowerCase(), `Key${name.at(-1).toUpperCase()}`, name.at(-1).toUpperCase().charCodeAt(0)] : /^(Digit)?\d$/.test(name) ? [name.at(-1), `Digit${name.at(-1)}`, name.charCodeAt(name.length - 1)] : [name, name, 0]);
  return { key: k[0], code: k[1], keyCode: k[2] };
};
export const IS = {
  levels: /^(all|game)?_?(levels?|stages?|maps?|rooms?|worlds?)_?(data|defs?|list|layouts?|configs?|maps?|specs?|info)?$/i,
  goal: /goal|exit|finish|flag|portal|end_?(zone|gate|flag)|trophy|home/i, key: /key|card|lever|switch|button|plate/i, heal: /heart|health|heal|potion|medkit|life|lives|food/i,
  check: /check|save|respawn|beacon|campfire/i, spring: /spring|bounc|trampoline|jump_?pad|launch/i, item: /coin|gem|star|collect|pickup|crystal|fruit|orb|ring|token|seed|cookie|berr/i,
  hazard: /spike|lava|hazard|trap|saw|enem|kill|death|thorn|fire|acid|laser|blade|slime|bat|crusher|turret|bullet|water|drone|bot\b|ghost|monster/i,
  won: /win|won|victor|clear|complete|finish|next|done|ending|beaten/i, lost: /over|lose|lost|fail/i, off: /^(game)?_?(over|lost)$/i,
};
const FAST = new Set('vx vy dx dy xv yv velx vely velocityx velocityy speedx speedy xvel yvel xspeed yspeed xvelocity yvelocity hsp vsp xs ys vel_x vel_y'.split(' '));
const num = Number.isFinite, last = (path) => /([\w$]+)(\[\d+\])*$/.exec(path)?.[1] ?? path;
const xy = (o) => (num(o.x) && num(o.y) ? o : [o.pos, o.position, o.p, o.loc].find((q) => q && num(q.x) && num(q.y)) ?? null);
export const singular = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/^_+|_+$/g, '').replace(/(ch|sh|x|ss)es$/, '$1').replace(/ies$/, 'y').replace(/([^s])s$/, '$1').replaceAll('_', ' ');

// Width and height, and where in it the given x and y are: 0 is left or top, 1 is right or bottom.
export const sizeOf = (o) => {
  const one = (...l) => l.find((v) => num(v) && v > 0), r = one(o.r, o.radius), w = one(o.w, o.width, o.size?.w, o.size?.width, o.size?.x, o.size, o.s, o.tileSize), h = one(o.h, o.height, o.size?.h, o.size?.height, o.size?.y, o.size, o.s, o.tileSize);
  return w || h ? { w: w ?? h, h: h ?? w, ax: 0, ay: 0 } : r ? { w: 2 * r, h: 2 * r, ax: 0.5, ay: 0.5 } : null;
};

export class Survey {
  constructor(page, setup, { tps, fps }) {
    // Every frame lasts exactly as long as the others, down to the last bit, no matter how late it is. Otherwise the
    // same jump works at one moment and fails at another. A bit too long, so that a game with steps of 1/60 s takes one.
    const ms = Math.ceil(1000 / fps * 1024) / 1024;
    Object.assign(this, { page, setup, tps, per: fps / tps, ms }); page.S.held = []; page.S.due = 0;
  }

  // ---- playing ----
  press(names) {
    const { S } = this.page;
    for (const k of S.held) if (!names.includes(k)) this.page.key(false, keyOf(k));
    for (const k of names) if (!S.held.includes(k)) this.page.key(true, keyOf(k));
    S.held = [...names];
  }
  async tick(n = 1) { const { page } = this; for (let i = 0; i < n; i++) for (page.S.due += this.per; page.S.due > 1 - 1e-6; page.S.due -= 1) { page.frame(this.ms); if (page.waiting.count !== (page.waiting.normal ?? 0)) await page.settled(); } }
  save() { return this.page.memory.save(); }
  load(s) { this.page.memory.load(s); }
  async attempt(from, f) { this.load(from); const r = await f(); this.load(from); return r; }

  // ---- what is there ----
  // Every object that can be reached by a name: object -> { path, get }.
  graph(limit = 30000) {
    const { page } = this, out = new Map(), todo = [];
    const add = (v, get, path, depth) => { if (v === null || typeof v !== 'object' && typeof v !== 'function' || out.has(v) || page.isHost(v)) return; const q = { path, get, depth }; out.set(v, q); todo.push([v, q]); };
    for (const [k, get] of page.variables()) add(get(), get, k, 0);
    const known = (f, path) => { for (let r = f[RECORD]?.at ? f[RECORD] : null; r; r = r.up) { const at = r; page.namesOf(at.id).forEach((k, i) => { try { add(at.at(i), () => at.at(i), k, 2); } catch { /* not there yet */ } }); } for (const v of f[RECORD]?.bound ?? []) add(v, () => v, `${path}.this`, 2); if (f[SELF]) add(f[SELF], () => f[SELF], `${path}.this`, 2); };
    for (const l of [page.S.on, page.document.$on]) for (const k in l) for (const q of l[k]) add(q.f, () => q.f, `on ${k}`, 1);
    for (const q of [...page.S.frames, ...page.S.timers]) add(q.f, () => q.f, 'loop', 1);
    for (let i = 0; i < todo.length && out.size < limit; i++) {
      const [v, q] = todo[i], { get, path, depth } = q;
      if (typeof v === 'function') { known(v, path); if (!Object.keys(v).length) continue; }
      if (Array.isArray(v)) { const here = IS.levels.test(last(path)) && v.length > 1 && !(typeof v[0] === 'string') ? this.level : null; for (let k = 0; k < Math.min(v.length, 3000); k++) if ((here === null || here === undefined || k === here) && typeof v[k] === 'object') add(v[k], () => get()?.[k], `${path}[${k}]`, depth + 1); continue; }
      if (v instanceof Map) { for (const k of v.keys()) add(v.get(k), () => get()?.get(k), `${path}.${String(k)}`, depth + 1); continue; }
      if (v instanceof Set) { let k = 0; for (const e of v) { const n = k++; add(e, () => [...get() ?? []][n], `${path}[${n}]`, depth + 1); } continue; }
      if (v instanceof Promise || v instanceof Date || ArrayBuffer.isView(v)) continue;
      if (v[RECORD]) known(v, path);
      for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); if ('value' in d) add(d.value, () => get()?.[k], `${path}.${k}`, depth + 1); }
    }
    return out;
  }
  // Every number, text and yes/no that has a name: path -> read it.
  scalars(graph = this.graph()) {
    const out = new Map(), { page } = this;
    for (const [k, get] of page.variables()) { const v = get(); if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === null) out.set(k, get); }
    for (const [o, { path, get, depth }] of graph) { if (depth > 3 || Array.isArray(o) || typeof o === 'function' || /\[\d+\]/.test(path)) continue; for (const k of Object.keys(o)) { const d = Object.getOwnPropertyDescriptor(o, k), v = d.value; if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === null && 'value' in d) out.set(`${path}.${k}`, () => get()?.[k]); } }
    return out;
  }
  bodies(graph = this.graph()) { const out = []; for (const [o, q] of graph) if (!Array.isArray(o) && typeof o === 'object' && xy(o)) out.push({ o, ...q }); return out; }

  // ---- the player ----
  // The one thing that goes right with one button and left with the other.
  async findPlayer(left, right, from) {
    const n = 24, { page } = this;
    if (this.setup.player) { const get = page.evaluator(this.setup.player); this.load(from); const o = get(); return o && xy(o) ? { path: this.setup.player, get, score: 1 } : null; }
    this.load(from);
    const list = this.bodies().slice(0, 4000), runs = [];
    for (const keys of [[], [right], [left]]) runs.push(await this.attempt(from, async () => { this.press(keys); await this.tick(n); return list.map(({ o, get }) => { const p = xy(o); const now = get(); return now === o ? [p.x, p.y] : null; }); }));
    const [none, r, l] = runs;
    let best = null;
    list.forEach((b, i) => {
      if (!none[i] || !r[i] || !l[i]) return;
      const to = r[i][0] - none[i][0], fro = l[i][0] - none[i][0];
      if (!(to > 1e-6 && fro < 1e-6 && to - fro > 1e-4)) return;
      const keys = Object.keys(b.o), quick = keys.some((k) => FAST.has(k.toLowerCase())) || ['vel', 'velocity', 'v', 'speed'].some((k) => b.o[k] && typeof b.o[k] === 'object');
      const score = 1 + 2 * quick + 2 * !!sizeOf(b.o) + 3 * /player|hero|\bchar|avatar/i.test(`${b.path} ${b.o.constructor?.name}`) - 4 * /cam|view|scroll|mouse_?(pos|x)|spawn|start|check/i.test(last(b.path)) - 0.1 * b.depth;
      if (!best || score > best.score) best = { ...b, score, moved: to - fro };
    });
    return best;
  }
  // Waits until the player listens to the buttons, and says how that came about.
  async control(left, right, from, waits = [0, 20, 60, 120, 240]) {
    let at = from, done = 0;
    for (const w of waits) {
      this.load(at); this.press([]); await this.tick(w - done); done = w; at = this.save();
      const p = await this.findPlayer(left, right, at);
      if (p) { this.load(at); return { player: p, at, waited: w }; }
    }
    return null;
  }

  // ---- getting to a level ----
  async begin() {
    const { page, setup } = this, fresh = this.save(), sides = setup.keys?.left ? [[setup.keys.left].flat()[0], [setup.keys.right].flat()[0]] : null;
    const text = page.sources.join('\n'), arrows = /ArrowLeft|arrowleft|\b37\b/.test(text), wasd = /['"`](KeyA|a|A)['"`]|KeyA\b|\b65\b/.test(text);
    const pairs = sides ? [sides] : [...arrows ? [['ArrowLeft', 'ArrowRight']] : [], ...wasd ? [['a', 'd']] : []];
    if (!pairs.length) pairs.push(['ArrowLeft', 'ArrowRight'], ['a', 'd']);
    const buttons = page.document.documentElement.all().filter((e) => (e.localName === 'button' || e.onclick || e.$on.click || e.localName === 'a') && e.localName !== 'canvas');
    buttons.sort((a, b) => /start|play|begin|new/i.test(b.textContent + b.id) - /start|play|begin|new/i.test(a.textContent + a.id));
    const canvas = page.document.querySelector('canvas');
    const ways = setup.start ? [Array.isArray(setup.start) ? ['keys', ...setup.start] : ['code', setup.start]] : [[], ['keys', 'Enter'], ['keys', 'Space'], ...buttons.slice(0, 6).map((b) => ['click', b]), ['click', canvas], ['keys', 'Enter', 'Enter'], ['keys', 'Space', 'Space'], ['keys', pairs[0][1]]];
    for (const way of ways) for (const [l, r] of pairs) {
      this.load(fresh);
      await this.go(way);
      const c = await this.control(l, r, this.save(), way.length ? [2, 60, 180, 300] : [2, 60]);
      if (c) { Object.assign(this, { left: l, right: r, way }); return c; }
    }
    this.load(fresh);
    return null;
  }
  async go(way) { // presses the buttons that start the game
    const [kind, ...what] = way;
    if (kind === 'code') this.page.evaluator(what[0])();
    if (kind === 'click' && what[0]) this.page.click(what[0], 10, 10);
    if (kind === 'keys') for (const k of what) { this.press([k]); await this.tick(3); this.press([]); await this.tick(20); }
    await this.page.settled(); await this.tick(1);
  }

  // How many levels are there, and how do you get to one?
  async levels(from) {
    const { page, setup } = this;
    this.load(from);
    const graph = this.graph();
    let count = Array.isArray(setup.levels) ? setup.levels.length : setup.levels ?? 0;
    if (!count) for (const [o, { path }] of graph) if (Array.isArray(o) && o.length > 1 && o.length < 200 && IS.levels.test(last(path)) && typeof o[0] === 'object' && o[0] !== null && !(num(o[0].x) && num(o[0].y))) { count = o.length; break; }
    if (!count) for (const [o, { path }] of graph) if (Array.isArray(o) && o.length > 1 && o.length < 50 && IS.levels.test(last(path)) && typeof o[0] === 'function') { count = o.length; break; }
    if (count < 2) return { count: 1, open: null };
    const NAME = /^_?(load|start|init|set|go_?to|open|enter|begin|play|setup|build|reset|select|change|switch|create|make)_?(level|stage|map|room|world)s?$/i, ways = [];
    for (const [k, get] of page.variables()) if (typeof get() === 'function' && NAME.test(k)) ways.push([k, (n) => get()(n)]);
    for (const [o, { path, get, depth }] of graph) {
      if (Array.isArray(o) || depth > 4) continue;
      const seen = new Set();
      for (let p = o; p && p !== Object.prototype && p !== Function.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) if (!seen.has(k) && NAME.test(k)) { seen.add(k); if (typeof Object.getOwnPropertyDescriptor(p, k).value === 'function') ways.push([`${path}.${k}`, (n) => get()[k](n)]); }
    }
    const given = setup.load && page.evaluator(setup.load.replace(/\bn\b/g, '$a')), own = given && ((n) => given(n + 1));
    if (own) ways.splice(0, Infinity, [setup.load, own]);
    const rank = (k) => (/load|go|start|open|enter/i.test(k) ? 0 : 1) + (/reset|init|build|create|make/i.test(k) ? 1 : 0);
    ways.sort((a, b) => rank(last(a[0])) - rank(last(b[0])));
    const face = () => this.bodies().filter((b) => !/\[\d+\]/.test(b.path) || !IS.levels.test(last(b.path))).slice(0, 400).map(({ o, path }) => `${path}:${Math.round(xy(o).x)},${Math.round(xy(o).y)}`).join(' ');
    for (const [name, open] of ways) {
      const at = [];
      for (const n of [0, 1, 2]) at.push(await this.attempt(from, async () => {
        const errors = page.errors.length;
        try { open(n); } catch { return null; }
        await page.settled(); await this.tick(1);
        if (page.errors.length > errors) { page.errors.length = errors; return null; }
        const s = this.save(), c = await this.control(this.left, this.right, s, [0, 30, 120, 300]);
        this.load(c ? c.at : s);
        const nums = new Map([...this.scalars()].map(([k, get]) => [k, get()]));
        return { face: face(), ok: !!c, nums };
      }));
      const first = at[0]?.ok ? 0 : 1, a = at[first], b = at[first + 1];
      if (!a || !b?.ok || a.face === b.face) continue;
      // The variable that says which level this is.
      const index = [...a.nums].filter(([k, v]) => num(v) && b.nums.get(k) === v + 1 && Math.abs(v - first) <= 1).map(([k]) => k).sort((p, q) => /level|lvl|stage|map|world|room|index|current/i.test(q) - /level|lvl|stage|map|world|room|index|current/i.test(p) || p.length - q.length)[0];
      return { count, name, first: a.nums.get(index) ?? first, index, open: (n) => open(n - 1 + first) };
    }
    return { count, open: own ? (n) => own(n - 1) : null };
  }
}
