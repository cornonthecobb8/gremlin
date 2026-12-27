// One level of a web game, as Gremlin sees it: solid things, items, dangers, checkpoints and the goal.
// Everything is sorted by experiment (see survey.js), then followed by its place in the game's own data.
import { IS, singular, tell } from './survey.js';
import { RECORD } from './memory.js';

const num = Number.isFinite, FAST = [/^_?(vx|dx|xv|velx|velocityx|speedx|xvel|xspeed|xvelocity|hsp|xs|vel_x)$/i, /^_?(vy|dy|yv|vely|velocityy|speedy|yvel|yspeed|yvelocity|vsp|ys|vel_y)$/i];
const xy = (o) => (num(o?.x) && num(o?.y) ? o : [o?.pos, o?.position, o?.p, o?.loc].find((q) => q && num(q.x) && num(q.y)) ?? null), last = (path) => /([\w$]+)(\[\d+\])*$/.exec(path)?.[1] ?? path;
const HP = /^(hp|health|hearts?|hit_?points|energy|cur(rent)?_?(hp|health))$/i, LIVES = /^(lives|life|lives_?left|num_?lives|player_?lives)$/i, GRID = /tile|cell|block|size|grid|unit|scale|^ts$|^t$|^s$/i;

export class World {
  constructor(survey, base) { this.v = survey; this.page = survey.page; this.base = base; }

  // ---- where things are, in the game's own units ----
  size(o) {
    const one = (...l) => l.find((q) => num(q) && q > 0), r = one(o.r, o.radius), w = one(o.w, o.width, o.size?.w, o.size?.width, o.size?.x, o.size, o.s, o.length), h = one(o.h, o.height, o.size?.h, o.size?.height, o.size?.y, o.size, o.s);
    if (w || h) return [w ?? h, h ?? w, 0, 0];
    if (r) return [2 * r, 2 * r, 0.5, 0.5];
    return null;
  }
  rect(o, extra) { // [left, top, width, height]
    if (Array.isArray(o)) return o.length >= 4 && o.slice(0, 4).every(num) ? o.slice(0, 4) : null;
    const p = xy(o), s = extra ?? this.size(o) ?? this.small;
    return p && s ? [p.x - s[0] * s[2], p.y - s[1] * s[3], s[0], s[1]] : null;
  }
  me() { return this.player.get(); }
  feet() { const p = xy(this.me()); if (!p) return null; const [w, h, ax, ay] = this.body; return [p.x + (0.5 - ax) * w, p.y + (1 - ay) * h]; }
  put(cx, feet, vy = 0) {
    const o = this.me(), p = xy(o), [w, h, ax, ay] = this.body;
    p.x = cx - (0.5 - ax) * w; p.y = feet - (1 - ay) * h;
    for (const q of [o, o.vel, o.velocity, o.v, o.speed]) if (q && typeof q === 'object') for (const k of Object.keys(q)) { if (FAST[0].test(k) || q !== o && k === 'x') q[k] = 0; else if (FAST[1].test(k) || q !== o && k === 'y') q[k] = vy; }
  }
  speed() { const o = this.me(); for (const q of [o, o?.vel, o?.velocity, o?.v, o?.speed]) if (q && typeof q === 'object') for (const k of Object.keys(q)) if (num(q[k]) && (FAST[1].test(k) || q !== o && k === 'y')) return q[k]; return null; }
  numbers() { const out = new Map(); for (const [k, get] of this.names) { if (this.ofMoving(k)) continue; try { out.set(k, get()); } catch { out.set(k, undefined); } } const o = this.me(); if (o) for (const k of Object.keys(o)) if (typeof o[k] !== 'object' && typeof o[k] !== 'function' && !this.ofMoving(`${this.player.path}.${k}`)) out.set(`player.${k}`, o[k]); return out; }
  ofMoving(k) { return k.startsWith(`${this.player.path}.`) && /^_?(x|y|v|d[xy]|prev|last|old|on|is_?on|ground|air|look|fac|dir|ride|jump|can_?jump|coyote|stand|anim|frame|flip|left|right|run|walk|squash|scale|angle|rot|buffer|hopping|w$|h$)/i.test(last(k)) || /cam(era)?(\.|_|[XY]|$)|scroll|shake/i.test(k); }
  // Lasting harm: less health, fewer lives, another death counted, or not alive any more.
  harm(a, b) {
    for (const [k, v] of b) {
      const was = a.get(k), n = last(k);
      if (was === v) continue;
      if (num(v) && num(was) && (HP.test(n) || LIVES.test(n)) && v < was) return true;
      if (/death|died|dead|dying|falls|hurt|burnt|respawns/i.test(n) && (v === true || num(v) && num(was) && v > was)) return true;
      if (/alive/i.test(n) && v === false) return true;
      if (typeof v === 'string' && /dead|dying|die|over|lost|hurt/i.test(v) && /state|mode|phase|status|screen|anim/i.test(n)) return true;
    }
    return false;
  }

  // ---- finding out ----
  async study() {
    const { v, page } = this, { setup } = v;
    v.load(this.base);
    const graph = v.graph();
    this.player = { path: v.player.path, get: v.player.get };
    this.names = v.scalars(graph);
    const own = this.size(this.me()), named = (re) => { for (const [k, get] of this.names) if (re.test(last(k)) && num(get()) && get() > 0) return get(); };
    const w = setup.playerSize?.[0] ?? own?.[0] ?? named(/^(player|p|hero|pl)_?(w|width|size)$/i), h = setup.playerSize?.[1] ?? own?.[1] ?? named(/^(player|p|hero|pl)_?(h|height|size)$/i);
    if (!w && !h) return 'Gremlin found the player but not its size. Set "playerSize" to [width, height] in the game\'s own units.';
    this.body = [w ?? h, h ?? w, own?.[2] ?? 0, own?.[3] ?? 0];
    this.small = [this.body[1] <= 4 ? 1 : this.body[1] * 0.6, this.body[1] <= 4 ? 1 : this.body[1] * 0.6, 0, 0];
    this.unit = setup.unitsPerMeter ?? this.body[1] / 1.5;
    this.canvas = page.document.documentElement.all().find((e) => e.localName === 'canvas' && e.ctx) ?? { width: 1280, height: 720 };

    // Wait until the player stands still on something.
    let still = 0, y = null;
    for (let i = 0; i < 240 && still < 6; i++) { v.press([]); await v.tick(); const f = this.feet(); still = f && y !== null && Math.abs(f[1] - y) < 1e-6 ? still + 1 : 0; y = f?.[1]; }
    this.calm = still >= 6;
    if (!this.calm) v.load(this.base);
    else { // Many games protect the player for a moment at the start. Wait for that to end.
      const s = v.save(), f = this.feet();
      await v.tick(130);
      const g = this.feet();
      if (!g || Math.hypot(f[0] - g[0], f[1] - g[1]) > 1e-3) v.load(s);
    }
    this.rest = v.save();
    await this.findJump();

    const list = this.gather(graph), rests = this.feet();
    // Is the player's position its corner, its middle or its feet? Whatever it stands on tells.
    if (setup.playerAnchor) [this.body[2], this.body[3]] = setup.playerAnchor;
    else if (this.calm) {
      const p = xy(this.me()), [bw, bh] = this.body, tops = list.map((b) => b.rect()).filter(Boolean), T = this.scales();
      const fit = ([ax, ay]) => { const cx = p.x + (0.5 - ax) * bw, f = p.y + (1 - ay) * bh; return tops.some((r) => Math.abs(r[1] - f) < Math.max(0.03 * bh, 1e-3) && cx + bw / 2 > r[0] && cx - bw / 2 < r[0] + r[2]) || this.grids.some((g) => T.some((t) => Math.abs(f / t - Math.round(f / t)) < 0.03 && this.cell(g, Math.round(f / t), Math.floor(cx / t)) !== undefined)); };
      const tries = [[this.body[2], this.body[3]], [0, 0], [0.5, 1], [0.5, 0.5], [0, 1]], hit = tries.find(fit);
      if (hit) { this.body[2] = hit[0]; this.body[3] = hit[1]; }
    }
    const before = this.numbers();
    this.control = await v.attempt(this.air, async () => { const out = []; for (let i = 0; i < 24; i++) { await v.tick(); out.push(this.numbers()); } return out; });
    this.idle = (k, i) => this.control[Math.min(i, 23)].get(k) !== before.get(k);
    this.before = before;
    v.load(this.rest);
    await this.findGrid();
    await this.sort(list);
    return rests ? null : 'The player disappeared.';
  }

  // Which button jumps? And a moment in the air, where nothing holds on to the player: the experiments start there.
  async findJump() {
    const { v } = this, { setup } = v, [, h] = this.body, given = setup.keys?.jump && [setup.keys.jump].flat()[0];
    this.air = this.rest;
    if (!this.calm) return;
    let best = null;
    for (const key of given ? [given] : ['Space', 'ArrowUp', 'w', 'z', 'x', 'k', 'c', 'j', 'Shift', 'Control', 'Enter'].filter((k) => k !== v.left && k !== v.right)) {
      const from = this.feet(), got = await v.attempt(this.rest, async () => {
        let top = from[1], s = null, leap = 0;
        for (let i = 0; i < 90; i++) { v.press(i < 40 && !s ? [key] : []); await v.tick(); const f = this.feet(); if (!f) return null; leap = Math.min(leap, this.speed() ?? 0); if (f[1] < top - 1e-6) top = f[1]; else if (top < from[1] - 0.25 * h) { v.press([]); await v.tick(); s = v.save(); break; } }
        return s && { rise: from[1] - top, s, leap };
      });
      if (got && (!best || got.rise > best.rise * 1.3)) best = { ...got, key };
    }
    if (best) { this.jump = best.key; this.air = best.s; this.leap = best.leap; }
  }

  // Everything with a place, except the player, the camera and the like, in groups that belong together.
  gather(graph) {
    const { v } = this, me = this.me(), out = [], given = this.given(), mine = new Set(Object.values(me).filter((q) => q && typeof q === 'object' && !Array.isArray(q)));
    // What the player holds on to belongs to the player, unless it is also in one of the game's lists.
    if (mine.size) { graph = new Map(graph); for (const [o, { path, get, depth }] of [...graph]) if (Array.isArray(o)) o.forEach((q, i) => { if (mine.has(q)) { mine.delete(q); graph.set(q, { path: `${path}[${i}]`, get: () => get()?.[i], depth: depth + 1 }); } }); }
    this.grids = [];
    const kindOf = (o, path) => {
      for (const k of ['type', 'kind', 'name', 'id', 't', 'tag']) if (typeof o[k] === 'string' && /^[a-z][\w -]{1,24}$/i.test(o[k])) return o[k];
      const maker = o[RECORD]?.id && this.page.makerOf(o[RECORD].id);
      if (maker && !/^(load|init|start|build|setup|open|update|create_?level|main|reset)/i.test(maker)) return maker.replace(/^(make|create|new|add|spawn)_?(?=[A-Z_])/, '');
      const c = o.constructor?.name;
      return c && c !== 'Object' && c.length > 2 ? c : last(path);
    };
    for (const [o, { path, get, depth }] of graph) {
      if (o === me || mine.has(o)) continue;
      if (Array.isArray(o)) {
        if (o.length >= 4 && o.length < 2000 && o.every((r) => (typeof r === 'string' || Array.isArray(r) && r.every((c) => typeof c !== 'object' || c === null)) && r.length >= 6)) this.grids.push({ path, get });
        else if (o.length && o.every((r) => Array.isArray(r) && r.length >= 4 && r.length <= 8 && r.slice(0, 4).every(num))) o.forEach((r, i) => out.push({ o: r, kind: last(path), group: path, get: () => get()?.[i], home: get }));
        continue;
      }
      if (typeof o === 'function' || !xy(o) || xy(o) !== o && graph.has(o) && depth > 6) continue;
      if (/cam|view(port)?$|scroll|pointer|cursor|mouse_?pos|particle|spark|star(s|field)$|cloud|confetti|dust|trail|parallax|background|decor/i.test(last(path)) && !given.has(o)) continue;
      const list = /^(.*)\[\d+\]$/.exec(path)?.[1], kind = kindOf(o, path), home = list && graph.get(o) ? this.homeOf(graph, list) : null;
      if (!list && !this.size(o) && /spawn|start|respawn|origin|size|vel|speed|gravity|offset|target/i.test(last(path))) continue;
      out.push({ o, kind, group: `${list ?? path} ${kind} ${Object.keys(o).length > 40 ? '' : ''}`, get, home });
    }
    for (const b of out) { const s = Array.isArray(b.o) ? null : this.size(b.o) ?? this.small; b.extra = s; b.rect = () => { const o = b.now === undefined ? b.o : b.now; return o ? this.rect(o, b.extra && !this.size(o) ? b.extra : undefined) : null; }; b.use = given.get(b.o); }
    return out;
  }
  homeOf(graph, path) { for (const [, q] of graph) if (q.path === path) return q.get; return null; }
  given() { // what the setup file says
    const map = new Map();
    for (const [k, use] of [['solid', 'solid'], ['hazards', 'hazard'], ['items', 'item'], ['keyItems', 'key'], ['checkpoints', 'checkpoint'], ['springs', 'spring'], ['goal', 'goal'], ['enemies', 'enemy'], ['ignore', 'none']]) {
      const s = this.v.setup[k];
      if (!s) continue;
      const got = this.page.evaluator(s)();
      for (const o of Array.isArray(got) ? got.flat() : [got]) if (o && typeof o === 'object') map.set(o, use);
    }
    return map;
  }

  // ---- maps made of tiles ----
  scales() { const out = [1]; for (const [k, get] of this.names) { const q = get(); if (num(q) && q >= 4 && q <= 256 && GRID.test(last(k)) && !out.includes(q)) out.push(q); } return out.sort((a, b) => b - a); }
  cell(g, r, c) { const row = g.get()?.[r]; return row === undefined || row === null ? undefined : row[c]; }
  async findGrid() {
    this.tiles = null;
    const { v, page } = this, f = this.feet();
    if (!this.calm || !f) return;
    const [w, h] = this.body, cv = this.canvas;
    for (const g of this.grids) for (const T of this.scales()) for (const top of [0, (cv.height ?? 0) - (g.get()?.length ?? 0) * T]) {
      const row = (f[1] - top) / T, r = Math.round(row);
      if (Math.abs(row - r) > 0.04 || top !== 0 && T === 1) continue;
      const cols = [...new Set([-0.45, 0, 0.45].map((q) => Math.floor((f[0] + q * w) / T)))], air = this.cell(g, r - 1, cols.at(-1) ?? 0), under = cols.map((c) => this.cell(g, r, c));
      if (air === undefined || !under.some((q) => q !== undefined && q !== air)) continue;
      // Take the floor away. Does the player fall?
      const fell = await v.attempt(this.rest, async () => {
        const rows = g.get();
        for (let k = r; k < Math.min(rows.length, r + 3); k++) for (let c = cols[0] - 1; c <= cols.at(-1) + 1; c++) { if (c < 0 || c >= rows[k].length) continue; if (typeof rows[k] === 'string') { try { rows[k] = rows[k].slice(0, c) + air + rows[k].slice(c + 1); } catch { return false; } } else rows[k][c] = air; }
        await v.tick(10);
        const q = this.feet();
        return !!q && q[1] > f[1] + 0.02 * h;
      });
      if (!fell) continue;
      this.tiles = { g, T, top, air: new Set([air]), solid: new Set(), doors: new Set(), soft: new Set(), oneWay: new Set(), use: new Map() };
      page.errors.length = 0;
      return;
    }
  }
  place(r, c) { const { T, top } = this.tiles; return [c * T, top + r * T, T, T]; }
  // What does each kind of tile do? Many letters in a map only say where the game has to put something. They look
  // the same as air here, because taking them away afterwards changes nothing.
  async sortTiles() {
    const { v } = this, t = this.tiles, rows = t.g.get(), where = new Map(), nothing = new Set(t.air);
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) { const q = rows[r][c]; if (!where.has(q)) where.set(q, []); where.get(q).push([r, c]); }
    let blank = [...t.air][0];
    const at = (r, c) => rows[r]?.[c], kinds = [...where].sort((a, b) => b[1].length - a[1].length);
    // Does it still happen when these tiles are not there?
    const without = (cells, test, from = this.air) => v.attempt(from, async () => {
      const now = t.g.get();
      for (const [r, c] of cells) { if (typeof now[r] === 'string') { try { now[r] = now[r].slice(0, c) + blank + now[r].slice(c + 1); } catch { return false; } } else now[r][c] = blank; }
      const was = this.air; this.air = v.save();
      try { return await test(); } finally { this.air = was; }
    });
    const some = (l) => l.filter((_, i) => l.length <= 3 || i === 0 || i === l.length - 1 || i === l.length >> 1), alike = (r, c) => [-2, -1, 0, 1, 2].flatMap((i) => [-2, -1, 0, 1, 2].map((k) => [r + i, c + k])).filter(([a, b]) => at(a, b) === at(r, c));
    for (let round = 0; round < 2; round++) {
      let news = false;
      for (const [q, cells] of kinds) {
        if (round && !nothing.has(q)) continue;
        // Best tried where there is room to stand: with nothing above it, or at least something else that is not solid.
        const open = (r, c, sure) => [1, 2].every((k) => r - k < 0 || (sure ? nothing.has(at(r - k, c)) && at(r - k, c) !== q : at(r - k, c) !== q && !t.solid.has(at(r - k, c)))), free = [cells.filter(([r, c]) => open(r, c, true)), cells.filter(([r, c]) => open(r, c))].find((l) => l.length) ?? cells;
        const tried = some(free);
        let firm = 0, what = null, soft = false, shut = 0;
        for (const [r, c] of tried) {
          const rect = () => this.place(r, c);
          if (await this.holds(rect) && !await without(alike(r, c), () => this.holds(rect))) { firm++; continue; }
          if (what) continue;
          const got = await this.touch({ rect, read: () => this.cell(t.g, r, c) }), same = got && !got.used && await without(alike(r, c), () => this.touch({ rect, read: () => this.cell(t.g, r, c) }));
          if (got && !(same && (got.harm ? same.harm : got.sent ? same.sent : same.changed.length))) what = got;
        }
        // Some tiles are only there now and then.
        if (!firm && !what) for (const [r, c] of tried) { const when = await this.sometimes(() => this.place(r, c)); if (when && !await without(alike(r, c), () => this.holds(() => this.place(r, c)), when)) { firm++; soft = true; } }
        if (firm && !soft) for (const [r, c] of tried) if (await this.falls(() => this.place(r, c))) { soft = true; break; }
        // A locked door may say something when the player touches it.
        if (!firm && !what?.harm && !what?.sent) for (const [r, c] of tried) if (await this.blocks(() => this.place(r, c)) && !await without(alike(r, c), () => this.blocks(() => this.place(r, c)))) shut++; // not something to stand on, but in the way, like a door
        if (firm) { t.solid.add(q); if (soft) t.soft.add(q); }
        else if (shut) { t.solid.add(q); t.doors.add(q); }
        else if (what) t.use.set(q, what);
        const none = !firm && !what && !shut;
        if (none !== nothing.has(q)) { news = true; if (none) nothing.add(q); else nothing.delete(q); }
        if (none && !round && cells.length > (where.get(blank)?.length ?? 0)) blank = q;
        if (tell) tell('tile', JSON.stringify(q), cells.length, 'tried', tried.join(' '), 'firm', firm, t.solid.has(q) ? [t.doors.has(q) ? 'door' : 'solid', soft && 'comes and goes'].filter(Boolean).join(', ') : what ? JSON.stringify({ ...what, changed: what.changed?.slice(0, 6) }) : 'nothing');
      }
      if (!news) break;
    }
    // Which of them can the player jump up through? That needs room below.
    for (const q of t.solid) for (const [r, c] of some(where.get(q).filter(([r, c]) => [-2, -1, 1, 2, 3].every((k) => r + k < 0 || r + k < rows.length && nothing.has(at(r + k, c)))))) if (await this.passes(() => this.place(r, c))) { t.oneWay.add(q); break; }
    if (tell) tell('one way', [...t.oneWay].join(' '), 'come and go', [...t.soft].join(' '));
    t.air = nothing;
  }

  // ---- experiments ----
  // Put the player on top of it. Does it stay there?
  async holds(rect) {
    const { v } = this, [w, h] = this.body;
    for (const part of [0.5, 0.25, 0.75]) {
      const yes = await v.attempt(this.air, async () => {
        const r = rect();
        if (!r || part !== 0.5 && r[2] < 2 * w || this.walled(r[0] + r[2] * part, r[1])) return false;
        this.put(r[0] + r[2] * part, r[1] - 0.03 * h);
        let good = 0, was = null; // someone who floats on the wind of a fan bobs up and down
        for (let i = 0; i < 12; i++) { await v.tick(); const f = this.feet(), q = rect(), off = f && q && f[1] - q[1]; good = f && q && Math.abs(off) < 0.08 * h && f[0] + w / 2 > q[0] && f[0] - w / 2 < q[0] + q[2] ? was !== null && Math.abs(off - was) > 0.01 * h ? 1 : good + 1 : 0; was = off; }
        if (good < 5) return false;
        // Not just frozen, such as in the moment of dying?
        for (const k of [v.right, v.left]) { const at = this.feet()?.[0]; v.press([k]); await v.tick(6); const to = this.feet()?.[0]; if (at !== undefined && to !== undefined && Math.abs(to - at) > 0.01 * w) return true; }
        return false;
      });
      if (yes) return true;
    }
    return false;
  }
  // The same moment, but a little later, for things that change with the clock.
  async moments() {
    if (this.laters) return this.laters;
    const { v } = this, out = [], hp = this.numbers();
    await v.attempt(this.rest, async () => { for (let i = 0; i < 7; i++) { v.press([]); await v.tick(40); if (!this.feet() || this.harm(hp, this.numbers())) break; out.push(v.save()); } });
    return (this.laters = out);
  }
  // Does it only hold the player at some moments?
  async sometimes(rect) {
    const was = this.air;
    try { for (const s of await this.moments()) { this.air = s; if (await this.holds(rect)) return s; } } finally { this.air = was; }
    return null;
  }
  // The player stands there. Does the floor give way after a while, or is it gone at other moments?
  async falls(rect) {
    const { v } = this, [, h] = this.body;
    const gone = await v.attempt(this.air, async () => { const r = rect(), a = this.numbers(); if (!r) return false; this.put(r[0] + r[2] / 2, r[1] - 0.03 * h); for (let i = 0; i < 150; i++) { await v.tick(); const f = this.feet(); if (!f || this.harm(a, this.numbers())) return false; if (i > 5 && f[1] > r[1] + 0.3 * h && f[1] < r[1] + 4 * h && Math.abs(f[0] - r[0] - r[2] / 2) < r[2]) return true; } return false; });
    if (gone) return true;
    for (const s of await this.moments()) if (await v.attempt(s, async () => { const r = rect(), a = this.numbers(); if (!r) return false; this.put(r[0] + r[2] / 2, r[1] - 0.03 * h); await v.tick(12); const f = this.feet(); return !!f && !this.harm(a, this.numbers()) && f[1] > r[1] + 0.15 * h && Math.abs(f[0] - r[0] - r[2] / 2) < r[2]; })) return true;
    return false;
  }
  // Can the player jump up through it?
  async passes(rect) {
    const { v } = this, [, h] = this.body;
    if (!this.jump || !this.leap) return false;
    return v.attempt(this.air, async () => {
      const r = rect(), under = r && r[1] + r[3] + 1.02 * h;
      if (!r) return false;
      this.put(r[0] + r[2] / 2, under, this.leap);
      for (let i = 0; i < 40; i++) { v.press([this.jump]); await v.tick(); const f = this.feet(); if (!f || Math.abs(f[0] - r[0] - r[2] / 2) > r[2]) return false; if (f[1] < r[1] - 0.02 * h) return true; }
      return false;
    });
  }
  // Would the player be inside a solid tile there?
  walled(x, feet) {
    const t = this.tiles, [w, h] = this.body;
    if (!t?.solid.size) return false;
    for (let r = Math.floor((feet - 0.9 * h - t.top) / t.T); r <= Math.floor((feet - 0.1 * h - t.top) / t.T); r++) for (let c = Math.floor((x - 0.4 * w) / t.T); c <= Math.floor((x + 0.4 * w) / t.T); c++) { const q = this.cell(t.g, r, c); if (t.solid.has(q) && !t.soft.has(q) && !t.oneWay.has(q)) return true; }
    return false;
  }
  // Is this what the game really uses, or only a copy? Move it out of the way: the player should not be held any more.
  async causes(b, test) {
    return this.v.attempt(this.air, async () => {
      const o = b.o, r = b.rect(), p = Array.isArray(o) ? null : xy(o), far = 60 * this.body[1];
      try { if (p) p.y += far; else o[1] += far; } catch { return true; }
      const now = b.rect();
      if (!now || Math.abs(now[1] - r[1] - far) > 1) return true;
      await this.v.tick(2);
      const then = b.rect();
      if (!then || Math.abs(then[1] - now[1]) > far / 2) return true; // the game put it back
      const s = this.v.save(), was = this.air;
      this.air = s;
      const same = await test(() => r);
      this.air = was;
      return !same;
    });
  }
  // Ways to stand inside something: at its bottom, around its middle, or with the head at its top.
  spots(r) { const h = this.body[1]; return [r[1] + r[3] - 0.03 * h, r[1] + r[3] / 2 + h / 2, r[1] + 0.97 * h]; }
  // Put the player inside it. What happens? `read` gives something that changes when it is used up.
  async touch({ rect, read, look }, from = this.air) {
    const { v } = this, [w, h] = this.body;
    for (const [part, n] of [[0, 3], [1, 3], [2, 3], [0, 12]]) {
      const got = await v.attempt(from, async () => {
        const r = rect();
        if (!r) return null;
        const feet = this.spots(r)[part], a = this.numbers(), was = read?.(), saw = look?.();
        this.put(r[0] + r[2] / 2, feet);
        let b, harm = false, up = 0, at = null;
        for (let i = 0; i < n; i++) {
          await v.tick(); b = this.numbers();
          const f = this.feet();
          if (this.harm(a, b)) harm = true;
          // Back at the start all of a sudden: that is what dying looks like.
          if (f && at && Math.hypot(f[0] - at[0], f[1] - at[1]) > 2 * h && i) harm = true;
          if (f) { up = Math.max(up, feet - f[1]); at = f; }
          if (harm) break;
        }
        const changed = [...b].filter(([k, q]) => a.has(k) && a.get(k) !== q && !this.idle(k, n - 1) && typeof q !== 'object').map(([k, q]) => ({ k, from: a.get(k), to: q }));
        const used = read ? read() !== was : look && JSON.stringify(look()) !== JSON.stringify(saw);
        return { harm, used, saw, sees: look?.(), changed, sent: v.info.index !== undefined && b.get(v.info.index) !== a.get(v.info.index) };
      });
      if (got && (got.harm || got.used || got.sent || got.changed.length)) return got;
    }
    return null;
  }
  // Walk into it from the side. Does it stop the player?
  async blocks(rect) {
    const { v } = this, [w, h] = this.body;
    for (const side of [-1, 1]) {
      const yes = await v.attempt(this.air, async () => {
        const r = rect();
        if (!r) return false;
        const edge = side < 0 ? r[0] : r[0] + r[2];
        this.put(edge + side * 0.8 * w, r[1] + r[3] - 0.03 * h);
        let still = 0, x = null;
        for (let i = 0; i < 60 && still < 6; i++) { v.press([side < 0 ? v.right : v.left]); await v.tick(); const f = this.feet(); if (!f || f[1] > r[1] + r[3] + h || f[1] < r[1]) return false; still = x !== null && Math.abs(f[0] - x) < 1e-3 * w ? still + 1 : 0; x = f[0]; }
        return still >= 6 && Math.abs(x + (side < 0 ? w / 2 : -w / 2) - edge) < 0.2 * w;
      });
      if (yes) return true;
    }
    return false;
  }
  // Fall onto it: does it throw the player up?
  async throwsUp(rect) {
    const { v } = this, [, h] = this.body;
    return v.attempt(this.air, async () => { const r = rect(); if (!r) return false; const from = r[1] - 0.3 * h; this.put(r[0] + r[2] / 2, from, 0.05 * h); for (let i = 0; i < 40; i++) { await v.tick(); const f = this.feet(); if (!f) return false; if (f[1] < from - 0.7 * h) return true; } return false; });
  }
  // After touching it and then dying, does the player wake up near it?
  async wakes(b) {
    const { v } = this, [, h] = this.body, deep = this.deep ??= Math.max(this.canvas.height ?? 0, ...this.solids.map((q) => q.rect()).filter(Boolean).map((r) => r[1] + r[3]), this.tiles ? this.tiles.g.get().length * this.tiles.T : 0) + 1.5 * h;
    const die = async () => { const f = this.feet(); if (!f) return null; this.put(f[0], deep); let at = null; for (let i = 0; i < 180; i++) { await v.tick(); const q = this.feet(); if (q && q[1] < deep - 2 * h) { at = q; break; } } return at; };
    this.wake ??= { at: await v.attempt(this.air, die) };
    const at = await v.attempt(this.air, async () => { const r = b.rect(); if (!r) return null; this.put(r[0] + r[2] / 2, r[1] + r[3] - 0.03 * h); await v.tick(3); return die(); }), r = b.rect();
    return !!at && !!this.wake.at && Math.hypot(at[0] - this.wake.at[0], at[1] - this.wake.at[1]) > 1.5 * h && Math.hypot(at[0] - r[0] - r[2] / 2, at[1] - r[1] - r[3]) < 5 * h;
  }

  async sort(list) {
    const { v, page } = this, { setup } = v, [w, h] = this.body;
    this.solids = []; this.things = []; this.marks = []; this.goal = null;
    if (this.tiles) await this.sortTiles();
    // What moves by itself? And what switches on and off by itself?
    v.load(this.rest);
    const from = list.map((b) => b.rect()), flags = (o) => (Array.isArray(o) ? [] : Object.keys(o).filter((k) => typeof o[k] === 'boolean')), was = list.map((b) => flags(b.o).map((k) => b.o[k]).join());
    for (let i = 0; i < 400; i++) { await v.tick(); if (i % 10 === 9) list.forEach((b, k) => { const r = b.rect(); if (r && from[k] && Math.hypot(r[0] - from[k][0], r[1] - from[k][1]) > 0.03 * h) b.moves = true; if (was[k] !== flags(b.o).map((q) => b.o[q]).join()) b.blinks = true; }); }
    v.load(this.rest);
    const groups = new Map();
    for (const b of list) { if (!groups.has(b.group)) groups.set(b.group, []); groups.get(b.group).push(b); }
    const see = (b) => () => { const o = b.o, there = b.home ? (b.home() ?? []).includes?.(o) !== false : (() => { try { return !!b.get(); } catch { return false; } })(); return Array.isArray(o) ? there : { there, ...Object.fromEntries(Object.keys(o).filter((k) => typeof o[k] === 'boolean' || typeof o[k] === 'string' || o[k] === null).map((k) => [k, o[k]])) }; };
    const flag = (a, b) => { for (const k of Object.keys(a)) if (k !== 'there' && a[k] !== b[k]) return [k, a[k]]; return null; };
    const loose = [], took = [];
    for (const [, all] of groups) {
      const use = all[0].use, some = all.length <= 4 ? all : [0, 1, 2, 3].map((i) => all[Math.floor((i * (all.length - 1)) / 3)]);
      if (use === 'none') continue;
      const label = singular(all[0].kind), says = (k) => IS[k].test(label);
      let firm = 0;
      if (use ? use === 'solid' : true) for (const b of some) if (await this.holds(b.rect) && (use || await this.causes(b, (r) => this.holds(r)))) firm++;
      if (use === 'solid' || !use && firm && firm * 2 >= some.length) { const thin = await this.passes(some[0].rect); for (const b of all) { b.thin = thin; this.solids.push(b); } continue; }
      const got = [];
      for (const b of some) { let q = await this.touch({ rect: b.rect, look: see(b) }); if (q?.harm && !use && !await this.causes(b, async (r) => (await this.touch({ rect: r }))?.harm)) q = null; if (q) got.push([b, q]); if (tell) tell('touch', b.group, JSON.stringify(b.rect()?.map(Math.round)), q && JSON.stringify({ harm: q.harm, used: q.used, sent: q.sent, changed: q.changed.slice(0, 5) })); }
      const count = (f) => got.filter(([, q]) => f(q)).length;
      if (use === 'goal' || !use && all.length === 1 && got.length && got[0][1].sent) { this.goal ??= { b: all[0], got: got[0]?.[1] }; continue; }
      const springy = use === 'spring' || !use && !count((q) => q.harm) && await this.throwsUp(some[0].rect) && await this.causes(some[0], (r) => this.throwsUp(r));
      if (springy) { for (const b of all) this.marks.push({ b, use: 'spring', kind: 'spring' }); continue; }
      if (use === 'hazard' || use === 'enemy' || !use && count((q) => q.harm) * 2 >= Math.max(1, got.length) && got.length) {
        let beaten = null;
        const foe = all.some((b) => b.moves) || says('hazard') && /enem|monster|slime|bat|ghost|goblin|walker|crab|bug|beetle/i.test(label);
        if (foe || use === 'enemy') for (const b of some.slice(0, 2)) beaten ??= await v.attempt(this.air, async () => { const r = b.rect(), a = see(b)(); this.put(r[0] + r[2] / 2, r[1] - 0.1 * h, 0.12 * h); for (let i = 0; i < 8; i++) { await v.tick(); const q = see(b)(); if (!q.there || flag(a, q)) return { flag: flag(a, q) }; } return null; });
        for (const b of all) { this.marks.push({ b, use: 'hazard', kind: label || 'hazard' }); if (beaten) this.things.push({ b, use: 'enemy', kind: 'enemy', flag: beaten.flag }); }
        continue;
      }
      const used = got.filter(([, q]) => q.used);
      if (use === 'item' || use === 'key' || used.length) {
        const off = used.map(([, q]) => flag(q.saw, q.sees)).find(Boolean) ?? null, gone = used.some(([, q]) => q.sees?.there === false);
        // A checkpoint also changes when it is touched, but then the player wakes up there.
        if (use === 'checkpoint' || !gone && used.length && (says('check') || await this.wakes(used[0][0]))) { for (const b of all) this.marks.push({ b, use: 'checkpoint', kind: 'checkpoint' }); continue; }
        if (use === 'item' || use === 'key' || !says('heal')) { for (const b of all) this.things.push({ b, use: use === 'key' || !use && says('key') ? 'key' : 'score', kind: label, flag: off, counts: used[0]?.[1].changed ?? [] }); took.push(...all); continue; }
        continue;
      }
      if (use === 'checkpoint' || all.length <= 12 && (says('check') || got.length && await this.wakes(got[0][0]))) { for (const b of all) this.marks.push({ b, use: 'checkpoint', kind: 'checkpoint' }); continue; }
      if (!got.length && await this.blocks(some[0].rect) && await this.causes(some[0], (r) => this.blocks(r))) { for (const b of all) { b.door = true; this.solids.push(b); } continue; }
      // Something that looks dangerous by its name, but does nothing.
      if (!got.length && /^(spikes?|thorns?|brambles?|lava|acid|saws?|lasers?|hazards?)$/i.test(label)) { for (const b of all) this.marks.push({ b, use: 'hazard', kind: label }); continue; }
      if (all.length === 1) loose.push([all[0], got[0]?.[1], label]);
    }
    if (this.tiles) this.readTiles();
    const without = (skip) => v.attempt(this.air, async () => { for (const b of took) if (b.group !== skip) for (const i of [0, 1, 2]) { const r = b.rect(), a = JSON.stringify(see(b)()); if (!r) break; this.put(r[0] + r[2] / 2, this.spots(r)[i]); await v.tick(3); if (JSON.stringify(see(b)()) !== a) break; } const [x, y] = this.home(); this.put(x, y - 0.5 * h); await v.tick(1); return v.save(); }), rich = took.length ? await without() : this.air;
    // Which setting of a door says that it is open? Collect everything, and see what changes.
    for (const b of this.solids) if (!b.cell && !b.moves && (b.door || /door|gate|barrier|lock|fence/i.test(b.kind))) await v.attempt(this.air, async () => { const a = see(b)(); v.load(rich); await v.tick(2); b.flag = flag(a, see(b)()); });
    // The goal may need everything collected first, or some time before the next level opens.
    if (!this.goal) {
      const tries = [...loose].sort((a, b) => IS.goal.test(b[2]) - IS.goal.test(a[2]));
      const ends = async (b, start) => { // does the level end here?
        const q = await this.touch({ rect: b.rect, look: see(b) }, start);
        if (q?.harm) return null;
        const later = q && await v.attempt(start, async () => { const a = this.numbers(), r = b.rect(); if (!r) return null; this.put(r[0] + r[2] / 2, r[1] + r[3] - 0.03 * h); for (let i = 0; i < 240; i++) { await v.tick(); const c = v.info.index === undefined ? undefined : this.names.get(v.info.index)?.(); if (c !== a.get(v.info.index)) return true; } return false; });
        const says = q?.changed.find((c) => IS.won.test(last(c.k)) && c.to === true || typeof c.to === 'string' && IS.won.test(c.to));
        return later || says ? q : null;
      };
      find: for (const start of [this.air, rich]) for (const [b] of tries) {
        const got = await ends(b, start);
        if (!got) continue;
        this.goal = { b, got, locked: start === rich, needs: [] };
        if (start === rich) for (const kind of new Set(took.map((q) => q.group))) if (!await ends(b, await without(kind))) this.goal.needs.push(kind);
        break find;
      }
      const byName = tries.find(([, , label]) => IS.goal.test(label)) ?? tries.find(([b, q]) => q?.changed.length);
      if (!this.goal && byName) this.goal = { b: byName[0], got: byName[1] ?? await this.touch({ rect: byName[0].rect, look: see(byName[0]) }, rich) };
    }
    if (tell) tell('goal', this.goal && [this.goal.b.group, JSON.stringify(this.goal.got?.changed), this.goal.locked], 'loose', loose.map(([b]) => b.group));
    // Stand on every platform for a while: some fall away. In very long lists, the rest is like the others with the same settings.
    const kinds = new Map(), like = (b) => JSON.stringify(Object.entries(b.o).filter(([, q]) => typeof q === 'boolean' || typeof q === 'string'));
    for (const b of this.solids) if (!b.moves && !b.cell) { if (!kinds.has(b.group)) kinds.set(b.group, []); kinds.get(b.group).push(b); }
    for (const [, all] of kinds) for (const b of all.slice(0, 60)) {
      const off = await v.attempt(this.air, async () => { const r = b.rect(), a = see(b)(); this.put(r[0] + r[2] / 2, r[1] - 0.03 * h); for (let i = 0; i < 150; i++) { await v.tick(); const q = see(b)(), now = b.rect(); if (!q.there) return { gone: true }; if (now && now[1] > r[1] + h) return { falls: true }; const f = this.feet(); if (f && f[1] > r[1] + 0.3 * h && f[1] < r[1] + 4 * h && Math.abs(f[0] - r[0] - r[2] / 2) < r[2]) return { flag: flag(a, q) }; } return null; });
      if (off) for (const q of [b, ...all.slice(60).filter((o) => like(o) === like(b))]) { q.crumbles = true; q.flag = off.flag ?? null; }
    }
    page.errors.length = 0;
  }
  home() { const v = this.v; let f; const s = v.save(); v.load(this.rest); f = this.feet(); v.load(s); return f; }

  // Tiles become stretches of floor, dangers and items.
  readTiles() {
    const t = this.tiles, rows = t.g.get(), hard = (r, c) => t.solid.has(rows[r]?.[c]);
    const add = (r, c, n, q) => { const b = { cell: [r, c], n, q, group: `tile ${q}`, kind: 'tile', o: t, rect: () => { const p = this.place(r, c); return [p[0], p[1], p[2] * n, p[3]]; }, soft: t.soft.has(q), thin: t.oneWay.has(q) || t.doors.has(q) }; return b; };
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length;) {
      const q = rows[r][c];
      if (!t.solid.has(q)) { c++; continue; }
      let n = 1;
      while (c + n < rows[r].length && rows[r][c + n] === q && hard(r - 1, c + n) === hard(r - 1, c)) n++;
      this.solids.push(add(r, c, n, q)); c += n;
    }
    for (const [q, what] of t.use) for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length;) {
      if (rows[r][c] !== q) { c++; continue; }
      let n = 1;
      if (what.harm) while (rows[r][c + n] === q) n++;
      const b = add(r, c, n, q);
      if (what.sent) this.goal ??= { b, got: what };
      else if (what.harm) this.marks.push({ b, use: 'hazard', kind: q === '^' ? 'spikes' : 'hazard' });
      else if (what.used) this.things.push({ b, use: /k/i.test(String(q)) ? 'key' : 'score', kind: /k/i.test(String(q)) ? 'key' : 'item', flag: null, counts: what.changed });
      c += n;
    }
  }
}
