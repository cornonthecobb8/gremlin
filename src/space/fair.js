// Is the game fair? Things a player cannot know or expect: spikes that nobody can see before landing on
// them, dangers that begin without a warning, floors that look solid but are not, one mistake that is paid
// for twice, and places that can only be left by dying.
import { fullPath, inside, search } from './explore.js';
import { FRESH } from './actions.js';

const r1 = (n) => n.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`, mid = (b) => at({ x: b.x + b.w / 2, y: b.y + b.h, z: b.z + b.d / 2 });
const say = (kind) => ({ ground: 'platform', crumble: 'crumbling platform' }[kind] ?? kind).replaceAll('_', ' '), many = (kind) => (kind.endsWith('s') ? say(kind) : `${say(kind)}s`);
const evenly = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));
const ids = (off) => (off ? off.split(',').filter(Boolean) : []);
const debug = (...a) => { if (process.env.GREMLIN_DEBUG) console.error(...a); };
const MEMORY = 15; // seconds: what was on the screen longer ago does not count as seen
const GLIMPSE = 0.6; // seconds something has to be on the screen before people notice it and can still react
const IN_TIME = 0.75; // seconds: something that comes into view this long before it hurts can still be avoided
const QUIET = 1;   // seconds without any change before something hurts

export async function fair(x, { ticks, seed, only }) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const out = { found: [], used: 0 }, marks = info.marks ?? [], wait = (s) => Array(Math.round(s * tps)).fill(0);
  const add = (type, severity, title, detail, path, where, evidence = {}) => out.found.push({ type, severity, level: info.level, title, detail, evidence, actions: path, where: where && { x: where.x, y: where.y, z: where.z } });
  const run = async (from, path, options) => { const r = await d.run(from, path, options); out.used += r.ticks.length; return r; };
  const hazards = marks.filter((m) => m.use === 'hazard' && !m.moving), owner = new Map();
  for (const y of x.all ?? [x]) for (const s of y.spots) if (s.snap !== undefined && s.node) owner.set(s, y.d);
  // Places where the player stood, well after the last hit. Each belongs to the copy of the game that got there.
  const spots = [...owner.keys()], calm = (s) => !s.hurts || s.calm > 3 * tps, from = async (s, path, options) => { const r = await owner.get(s).run(s.snap, path, options); out.used += r.ticks.length; return r; };
  if (seen.crash) return out;
  // The boxes on the way to the goal, as positions.
  const wins = [];
  for (const w of new Set([seen.won, seen.safest].filter(Boolean))) wins.push((await run(0, fullPath(w))).ticks);
  const checks = { deadEnd, unseen, sudden, ghosts, twice };
  for (const [name, check] of Object.entries(checks)) if (!only || only.includes(name)) await check();
  return out;

  // ---- places that can only be left by dying ----
  async function deadEnd() {
    if (!seen.won) return;
    const good = new Set(['goal']), links = x.links ?? [...x.edges.values()].map((e) => [e.from, e.to]);
    for (let grew = true; grew;) { grew = false; for (const [a, b] of links) if (good.has(b) && !good.has(a)) { good.add(a); grew = true; } }
    const boxes = new Map(info.boxes.map((b) => [String(b.id), b])), lost = new Map();
    for (const y of x.all ?? [x]) for (const [n, v] of y.nodes) {
      const b = boxes.get(n.split('|')[1]), list = v.spots.filter((s) => s.snap !== undefined && calm(s));
      if (good.has(n) || n.includes('?') || !b || b.moving || b.kind === 'crumble' || !list.length) continue;
      const old = lost.get(b.id);
      if (!old || list.length > old.list.length) lost.set(b.id, { n, b, d: y.d, list, tries: (old?.tries ?? 0) + v.tries }); else old.tries += v.tries;
    }
    // The same platform may be fine with another key in the pocket, so nothing is lost there.
    const fine = new Set([...good].map((n) => n.split('|')[1]));
    const worst = [...lost.values()].filter((v) => !fine.has(String(v.b.id))).sort((a, b) => b.tries - a.tries).slice(0, 6);
    debug('DEADEND', info.level, worst.map((v) => `${v.b.id} ${mid(v.b)} tries ${v.tries}`));
    for (const v of worst) {
      const s = v.list.reduce((a, b) => (fullPath({ from: a.parent, actions: a.actions }).length <= fullPath({ from: b.parent, actions: b.actions }).length ? a : b));
      const idle = await v.d.run(s.snap, [FRESH, ...wait(2)]);
      out.used += idle.ticks.length;
      if (!idle.ticks.length || idle.ticks.at(-1).on !== v.b.id || idle.ticks.some((t) => t.events.length)) continue; // not a place to stay
      const r = await search(v.d, { ticks: Math.min(ticks, 60_000), seed: `${seed}/out/${v.b.id}`, head: v.list, careful: true, stopOnWin: true, arrived: (p) => good.has(p.node) || fine.has(String(p.on)) }); // (with another key in the pocket it still is the same place)
      out.used += r.used;
      debug('DEADEND', info.level, v.b.id, 'out', !!r.seen.won, 'used', r.used);
      if (r.seen.won || r.seen.crash) continue;
      const prize = info.things.find((q) => q.use !== 'enemy' && q.x > v.b.x - 1 && q.x < v.b.x + v.b.w + 1 && q.z > v.b.z - 1 && q.z < v.b.z + v.b.d + 1 && q.y > v.b.y && q.y < v.b.y + v.b.h + 4);
      add('dead-end', 'medium', `The only way out of a place on ${L} is to die`, `Once the player is on the ${say(v.b.kind)} around ${mid(v.b)}${prize ? `, where a ${say(prize.kind)} is waiting` : ''}, there is no way back to the rest of the level. Gremlin tried for ${r.used.toLocaleString('en-US')} moves. Only getting killed or starting over helps.`, fullPath({ from: s.parent, actions: s.actions }), s, { moves: r.used });
      return;
    }
  }

  // ---- dangers that nobody can see in time ----
  async function unseen() {
    const walls = info.boxes.filter((b) => b.opaque && b.exact !== false && !b.moving);
    // Can some of this be seen on the screen right now?
    const visible = (m, t, rim = 0.04) => { // rim: how much of the picture's edge does not count
      const { view, eye } = t.film;
      if (info.flat) { // Nobody notices something at the very edge of the picture, least of all while busy with something else.
        if (!view) return true;
        const edge = rim * (view[3] - view[1]);
        return Math.min(view[2] - edge, m.x + m.w) - Math.max(view[0] + edge, m.x) > Math.min(0.4, m.w / 2) && Math.min(view[3] - edge, m.y + m.h) - Math.max(view[1] + edge, m.y) > Math.min(0.2, m.h / 2);
      }
      if (!eye || eye.length < 11) return true;
      const [ex, ey, ez, fx, fy, fz, ux, uy, uz, wide, tall] = eye, tx = Math.tan((wide / 2) * (Math.PI / 180)), ty = Math.tan((tall / 2) * (Math.PI / 180)), sx = fy * uz - fz * uy, sy = fz * ux - fx * uz, sz = fx * uy - fy * ux, gone = ids(t.off);
      let clear = 0;
      for (const px of [0.1, 0.5, 0.9]) for (const pz of [0.1, 0.5, 0.9]) {
        const p = { x: m.x + m.w * px, y: m.y + m.h, z: m.z + m.d * pz }, vx = p.x - ex, vy = p.y - ey, vz = p.z - ez, deep = vx * fx + vy * fy + vz * fz;
        if (deep < 0.1 || Math.abs(vx * sx + vy * sy + vz * sz) > deep * tx || Math.abs(vx * ux + vy * uy + vz * uz) > deep * ty) continue;
        if (!walls.some((b) => crosses(b, { x: ex, y: ey, z: ez }, p) && !gone.includes(String(b.id)))) clear++;
      }
      return clear >= 3; // of 9 points
    };
    // Spikes often come in rows of single pieces.
    // (The bottom of the world is no surprise: everyone knows not to fall into a pit.)
    const beds = [], floor = Math.min(...info.boxes.map((b) => b.y));
    for (const h of hazards) {
      if (/kill|death|void|pit|abyss|bottom|bounds/i.test(h.kind) || h.y + h.h < floor) continue;
      const touch = beds.filter((b) => b.kind === h.kind && Math.abs(b.y - h.y) < 0.3 && ['x', 'z'].every((k, i) => Math.min(b[k] + b['wd'[i]], h[k] + h['wd'[i]]) - Math.max(b[k], h[k]) > -0.4)), all = [h, ...touch], one = { kind: h.kind };
      for (const [k, s] of [['x', 'w'], ['y', 'h'], ['z', 'd']]) { one[k] = Math.min(...all.map((q) => q[k])); one[s] = Math.max(...all.map((q) => q[k] + q[s])) - one[k]; }
      for (const b of touch) beds.splice(beds.indexOf(b), 1);
      beds.push(one);
    }
    // How far down can a drop go? In a game seen from the side, anywhere below the picture.
    const deep = info.flat ? 45 : 16;
    for (const m of beds.slice(0, 40)) {
      const cx = m.x + m.w / 2, cz = m.z + m.d / 2, aside = (p) => Math.hypot(Math.max(m.x - p.x, p.x - m.x - m.w, 0), Math.max(m.z - p.z, p.z - m.z - m.d, 0));
      // Is this somewhere the player is meant to go? Either people come past here, or something nice lies right above it.
      const lure = info.things.filter((q) => q.use !== 'enemy' && aside(q) < 0.6 && q.y > m.y + m.h && q.y < m.y + m.h + deep), way = wins.some((t) => t.some((p) => aside(p) < (info.flat ? 0.3 : 2) && p.y > m.y - 0.5 && p.y < m.y + 6));
      if (!lure.length && !way) continue;
      // Someone who comes back from further on knows what is there.
      const past = wins.map((t) => { const k = t.findIndex((p) => aside(p) < (info.flat ? 0.3 : 2) && p.y > m.y - 0.5 && p.y < m.y + 6); return t.slice(0, Math.max(0, k)).filter((_, i) => i % 5 === 0); });
      const onTheWay = (s) => lure.length || past.some((t) => t.some((p) => Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z) < 3));
      const near = spots.filter((s) => s.on > 0 && calm(s) && aside(s) < 7 && aside(s) > 0.3 && s.y > m.y - 2 && s.y < m.y + deep && onTheWay(s));
      const hits = [], touch = (p) => aside(p) < info.radius + 0.2 && p.y < m.y + m.h + 0.3 && p.y + info.height > m.y - 0.3;
      // Someone who was hurt before may know this place already, so begin with those who were not.
      for (const s of [...evenly(near.filter((q) => !q.hurts), 16), ...evenly(near.filter((q) => q.hurts), 8)]) {
        const way = info.moves.filter((q) => !info.actions[q.i].includes('jump')).sort((a, b) => (b.x * (cx - s.x) + b.z * (cz - s.z)) - (a.x * (cx - s.x) + a.z * (cz - s.z)))[0];
        for (const run of way.jump < 0 ? [null] : [null, 0.05, 0.25, 0.45]) {
          const path = run ? [way.i + FRESH, ...Array(Math.round(run * tps)).fill(way.i), ...Array(Math.round(0.3 * tps)).fill(way.jump), ...Array(Math.round(1.6 * tps)).fill(way.i), ...wait(info.flat ? 1.5 : 0)] : [way.i + FRESH, ...Array(Math.round((info.flat ? 0.8 : 2) * tps)).fill(way.i), ...wait(info.flat ? 2 : 0)];
          if (hits.length >= 8) break;
          const t = (await from(s, path)).ticks, i = t.findIndex((p) => p.events.some((e) => e.type === 'damage' || e.type === 'respawn'));
          if (i < 1 || !touch(t[i]) && !touch(t[i - 1])) continue;
          let up = i;
          while (up > 0 && touch(t[up - 1])) up--; // some games take a moment to notice the hit
          const land = up;
          while (up > 0 && !t[up - 1].on) up--; // when the player left the ground
          if (up > 0 && land - up > 3) hits.push({ s, path: path.slice(0, i + 1), up, i });
        }
      }
      const blind = [];
      for (const h of hits) {
        const whole = [...fullPath({ from: h.s.parent, actions: h.s.actions })], t = (await run(0, [...whole, ...h.path], { film: true })).ticks, last = whole.length + h.up, hit = t[whole.length + h.i];
        if (!hit?.events.some((e) => e.type === 'damage')) continue;
        // (A glimpse in the middle of a jump is not enough to notice something.)
        const saw = t.slice(Math.max(0, last - MEMORY * tps), last + 1).filter((p, k) => k % 3 === 0 && visible(m, p, 0.1)).length * 3 > GLIMPSE * tps;
        const first = t.slice(last).findIndex((p) => visible(m, p));
        const late = first < 0 ? 0 : (whole.length + h.i - last - first) / tps;
        debug('SEES', say(m.kind), mid(m), 'saw', saw, 'late', late.toFixed(2), 'view', t[last]?.film.view?.map((q) => q.toFixed(1)).join(' '), 'leaves', t[last]?.y.toFixed(1));
        if (!saw && late < IN_TIME) blind.push({ h, whole, hit, late });
      }
      debug('UNSEEN', info.level, say(m.kind), mid(m), 'lure', lure.length, 'way', way, 'near', near.length, 'hits', hits.length, 'blind', blind.length, blind.map((b) => b.late.toFixed(2)).join(' '));
      if (blind.length < 2 || blind.length < hits.length * 0.4) continue;
      const { h, whole, hit, late } = blind[0];
      const why = info.flat ? 'they are outside the picture' : 'something solid is in the way of the camera';
      add('unseen-danger', 'medium', `Danger on ${L} that cannot be seen before it is too late`, `The ${many(m.kind)} around ${mid(m)} hurt the player after a jump or a drop, but when the player leaves the ground ${why}. ${late > 0.05 ? `They come into view only ${late.toFixed(1)} seconds before the hit.` : 'They only come into view with the hit.'}${lure.length ? ` ${lure.length > 1 ? `${lure.length} things to collect lead` : 'Something to collect leads'} right there.` : ''}`, [...whole, ...h.path], hit, { times: blind.length, of: hits.length });
      return;
    }
  }

  // ---- dangers that begin without a warning ----
  // Stand where it is about to hurt, and look at the thing: does anything about it change before it does?
  async function sudden() {
    if (!d.link) return;
    const done = new Set();
    for (const m of hazards) {
      if (done.has(m.kind) || done.size > 6) continue;
      const here = spots.filter((s) => s.on > 0 && calm(s) && inside(m, s, info));
      let odd = null, warned = 0, plain = 0;
      for (const s of evenly(here, 8)) {
        const t = (await from(s, [FRESH, ...wait(6)], { film: true, looks: [10000 + m.id] })).ticks, look = (i) => t[i].film.looks.get(10000 + m.id);
        const i = t.findIndex((p) => p.events.some((e) => e.type === 'damage'));
        if (i < QUIET * tps || t.slice(0, i).some((p) => !p.on)) continue;
        // The moment it begins has to be visible at all, or this is not the thing to look at.
        const near = Math.round(0.12 * tps), settling = Math.round(0.17 * tps), late = [], early = [];
        for (let k = 1; k < Math.min(t.length, i + near); k++) if (look(k) !== look(k - 1)) (k > i - near ? late : early).push(k);
        if (!late.length) continue;
        const calm = (i - (early.findLast((k) => k > settling) ?? 0)) / tps; // at first, the camera may still be catching up
        if (calm < QUIET) { warned++; continue; }
        plain++;
        if (!odd || calm > odd.calm) odd = { s, i, t, calm };
        if (plain >= 3) break;
      }
      debug('SUDDEN', info.level, say(m.kind), mid(m), 'here', here.length, 'plain', plain, 'warned', warned);
      if (plain + warned >= 2) done.add(m.kind);
      if (plain < 2 || warned) continue;
      const path = [...fullPath({ from: odd.s.parent, actions: odd.s.actions }), FRESH, ...wait(6)].slice(0, fullPath({ from: odd.s.parent, actions: odd.s.actions }).length + odd.i + 1);
      add('no-warning', 'medium', `A ${say(m.kind)} on ${L} hurts without any warning`, `The ${say(m.kind)} around ${mid(m)} was quiet, and the player stood there for ${r1(odd.calm)} seconds without anything about it changing. Then it went off and hurt at once. A glow, a sound or a shake just before that would make it fair.`, path, odd.t[odd.i], { kind: m.kind, quiet: odd.calm, tries: plain });
      return;
    }
  }

  // ---- things that look solid but are not ----
  // Something crumbles or opens, comes back into view, and the player falls through it.
  async function ghosts() {
    if (!d.link) return;
    const start = new Set(ids(info.start.off)), first = new Map(), byId = new Map(info.boxes.map((b) => [String(b.id), b])), length = (s) => fullPath({ from: s.parent, actions: s.actions }).length;
    for (const s of spots) for (const id of ids(s.off)) if (!start.has(id) && byId.has(id) && (!first.has(id) || length(s) < length(first.get(id)))) first.set(id, s);
    const kinds = new Map();
    for (const [id, s] of [...first].sort((a, b) => length(a[1]) - length(b[1]))) {
      const b = byId.get(id), n = kinds.get(b.kind) ?? 0;
      if (b.moving || n >= 3 || kinds.size > 5) continue;
      kinds.set(b.kind, n + 1);
      const fresh = (await run(0, wait(0.4), { film: true, looks: [b.id] })).ticks.at(-1)?.film.looks.get(b.id);
      const whole = fullPath({ from: s.parent, actions: s.actions }), path = [...whole, FRESH, ...wait(9)], t = (await run(0, path, { film: true, looks: [b.id] })).ticks;
      let changed = false, from = -1, best = null;
      for (let i = 0; i < t.length; i++) {
        const gone = ids(t[i].off).includes(id), same = t[i].film.looks.get(b.id) === fresh;
        if (gone && !same) changed = true;
        if (!(gone && same && changed)) { from = -1; continue; }
        if (from < 0) from = i;
        if (!best || i - from > best.to - best.from) best = { from, to: i };
      }
      debug('GHOST', info.level, id, say(b.kind), mid(b), 'look', fresh, 'changed', changed, 'as before for', best && (best.to - best.from) / tps);
      if (!fresh || !best || best.to - best.from < tps) continue;
      const end = best.from + tps, p = t[end];
      add('ghost-floor', 'high', `A ${say(b.kind)} on ${L} comes back, but the player falls through it`, `The ${say(b.kind)} around ${mid(b)} goes away and comes back. After that it looks the same as before, but it is not solid any more. Gremlin watched it for ${r1((best.to - best.from) / tps)} seconds.`, path.slice(0, end + 1), p, { kind: b.kind, seconds: (best.to - best.from) / tps });
      return;
    }
  }

  // ---- one mistake should cost one life ----
  async function twice() {
    if (!d.diary || !info.sees?.some((s) => s.startsWith('lives: '))) return;
    for (const [by, note] of seen.endings ?? []) {
      const path = [...fullPath(note), ...wait(2)], r = await d.diary(path), start = r.diary[0]?.[4];
      out.used += r.ticks ?? 0;
      const drops = r.diary.filter((n, i) => i && Number.isFinite(n[4]) && n[4] < r.diary[i - 1][4]), total = drops.length ? start - drops.at(-1)[4] : 0;
      debug('TWICE', info.level, by, 'lives', r.diary.map((n) => n[4]).join(), 'at', drops.map((n) => n[0]).join());
      if (total < 2 || drops[0][0] < path.length - 4 * tps) continue;
      const t = (await run(0, path)).ticks, again = t.slice(drops[0][0] + 2).some((p) => p.events.some((e) => e.type === 'damage' && !e.fatal));
      if (again) continue; // really hurt again after coming back
      add('double-death', 'high', `Dying once costs ${total} lives on ${L}`, `The player died one time (${by}), and the lives went from ${start} to ${drops.at(-1)[4]}${drops.length > 1 ? ` within ${((drops.at(-1)[0] - drops[0][0]) / tps).toFixed(1)} seconds` : ''}, with no button pressed after that.`, path.slice(0, Math.min(path.length, drops.at(-1)[0] + 2)), null, { lives: [start, drops.at(-1)[4]] });
      return;
    }
  }
}

// Does the line from a to c go through this box?
export function crosses(b, a, c) {
  let lo = 0, hi = 1;
  for (const [k, s] of [['x', 'w'], ['y', 'h'], ['z', 'd']]) {
    const v = c[k] - a[k], p = b[k] - a[k], q = p + b[s];
    if (Math.abs(v) < 1e-9) { if (p > 0 || q < 0) return false; continue; }
    lo = Math.max(lo, Math.min(p / v, q / v)); hi = Math.min(hi, Math.max(p / v, q / v));
  }
  return hi - lo > 1e-6;
}
