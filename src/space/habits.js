// Things players take for granted: moving platforms carry you, you can jump wherever you stand, walls do
// not hold you, a dash runs out, and there is a way to get every coin unharmed.
import { fullPath, search } from './explore.js';
import { FRESH, plain } from './actions.js';

const r1 = (n) => n.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`;
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const evenly = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

export async function habits(x, { ticks, seed, remote, known = [] }) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const found = [];
  let used = 0;
  if (seen.crash) return { found, used };
  const debug = (...a) => process.env.GREMLIN_DEBUG && console.error('HABITS', info.level, ...a);
  const add = (type, severity, title, detail, note, evidence = {}) => found.push({ type, severity, level: info.level, title, detail, evidence, actions: note.path ?? fullPath(note), where: { x: note.x, y: note.y, z: note.z } });
  const hold = (a, seconds) => Array(Math.max(1, Math.round(seconds * tps))).fill(a), press = (a, seconds) => { const out = hold(a, seconds); out[0] += FRESH; return out; };
  const all = (x.all ?? [x]).flatMap((y) => y.spots.filter((s) => s.snap !== undefined && s.node && s.on > 0).map((s) => ({ s, d: y.d })));
  const play = async ({ s, d: own }, actions, film) => { const r = await own.run(s.snap, actions, { film }); used += r.ticks.length; return r.ticks; };
  const quiet = (t) => !t.events.some((e) => e.type === 'damage' || e.type === 'respawn');
  const boxes = new Map(info.boxes.map((b) => [b.id, b])), on = new Map();
  for (const q of all) (on.get(q.s.on) ?? on.set(q.s.on, []).get(q.s.on)).push(q);

  // ---- moving platforms should carry the player ----
  const carried = [], slipped = [];
  for (const b of info.boxes.filter((q) => q.moving && on.has(q.id)).slice(0, 12)) {
    let carry = 0;
    const slip = [];
    for (const q of evenly(on.get(b.id), 16)) {
      const path = press(0, 3), t = await play(q, path, true), from = Math.round(tps * 0.15), box = (p) => p.film.boxes.find((o) => o[7] === b.id);
      let end = from;
      while (end < t.length && t[end].on === b.id && quiet(t[end]) && box(t[end])) end++;
      if (end - 1 <= from) continue;
      const i = end - 1, p = box(t[from]), r = box(t[i]), mx = r[1] + r[4] / 2 - p[1] - p[4] / 2, mz = r[3] + r[6] / 2 - p[3] - p[6] / 2, went = Math.hypot(mx, mz), left = Math.hypot(t[i].x - t[from].x - mx, t[i].z - t[from].z - mz);
      if (went < 0.3) continue; // it only went up and down, or hardly moved
      if (left < went * 0.25) carry++;
      else if (left > went * 0.6) slip.push({ from: q.d === d ? q.s : null, path: q.d === d ? undefined : [...fullPath({ from: q.s.parent, actions: q.s.actions }), ...path.slice(0, end)], actions: path.slice(0, end), x: t[i].x, y: t[i].y, z: t[i].z, left });
    }
    if (carry) carried.push(b); else if (slip.length >= 3) slipped.push({ b, slip });
  }
  debug('carried', carried.length, 'slipped', slipped.length);
  if (slipped.length) {
    const { b, slip } = slipped[0], n = slip[0];
    add('no-carry', 'medium', `A moving platform on ${L} does not carry the player`, `The platform that starts around ${at({ x: b.x + b.w / 2, y: b.y + b.h, z: b.z + b.d / 2 })} slides away under a player who stands still.${carried.length ? ' Other platforms on this level do carry the player.' : ''}`, n, { others: carried.length });
  }

  // ---- you should be able to jump wherever you can stand ----
  const jump = info.actions.indexOf('jump');
  if (jump > 0) {
    const rise = async (q, act) => { const t = await play(q, [...press(0, 0.1), ...press(act, 0.3), ...hold(0, 0.3)]), n = t.findIndex((p) => !quiet(p)), y0 = t[Math.round(tps * 0.1) - 1]; return !y0 || !y0.on || (n >= 0 && n < tps * 0.45) ? null : Math.max(...t.map((p) => p.y)) - y0.y; };
    const high = new Map();
    for (const [id, list] of on) {
      if (list.length < 3 || high.size >= 60) continue;
      const got = [];
      for (const q of evenly(list, 5)) { const h = await rise(q, jump); if (h !== null) got.push({ q, h }); }
      if (got.length >= 3) high.set(id, got);
    }
    const usual = middle([...high.values()].map((g) => Math.max(...g.map((o) => o.h)))) ?? 0, dead = [];
    const free = (s) => !info.boxes.some((b) => b.id !== s.on && s.x + info.radius > b.x - 0.1 && s.x - info.radius < b.x + b.w + 0.1 && (info.flat || (s.z + info.radius > b.z - 0.1 && s.z - info.radius < b.z + b.d + 0.1)) && b.y + b.h > s.y + 0.3 && b.y < s.y + info.height + usual + 0.2);
    for (const [id, got] of usual > 0.5 && high.size >= 5 ? high : []) {
      const open = got.filter((o) => free(o.q.s));
      if (open.length < 3 || open.some((o) => o.h > usual * 0.3)) continue;
      let works = false; // maybe it works while running
      for (const o of open.slice(0, 3)) for (const m of info.moves.filter((w) => w.jump >= 0)) if (!works && (await rise(o.q, m.jump) ?? 0) > usual * 0.5) works = true;
      if (!works) dead.push({ box: boxes.get(id), got: open });
    }
    debug('jump', r1(usual), 'boxes', high.size, 'dead', dead.map((o) => o.box?.id));
    if (dead.length && dead.length <= high.size * 0.4) {
      const { box: b, got } = dead[0], { s } = got[0].q, path = [...fullPath({ from: s.parent, actions: s.actions }), ...press(0, 0.1), ...press(jump, 0.3)];
      add('no-jump', 'medium', `The player cannot jump from a platform on ${L}`, `Pressing jump on the ${b.moving ? 'moving platform that starts' : 'platform'} around ${at({ x: b.x + b.w / 2, y: b.y + b.h, z: b.z + b.d / 2 })} does nothing, though there is room above it. From other platforms the player jumps ${r1(usual)} m high.`, { path, x: s.x, y: s.y, z: s.z }, { usual });
    }
  }

  // ---- pushing against a wall in the air should not hold the player up ----
  const stuck = [], walls = info.boxes.filter((b) => !b.moving && b.h > 0.9), tried = new Map();
  for (const q of evenly(all, 1500)) {
    if (stuck.length >= 3 || tried.size >= 14) break;
    const { s } = q;
    for (const b of walls) {
      if ((tried.get(b.id) ?? 0) >= 3 || b.id === s.on || b.y + b.h < s.y + 0.9 || b.y > s.y + 1) continue;
      const dx = Math.max(b.x - s.x, 0) || Math.min(b.x + b.w - s.x, 0), dz = info.flat ? 0 : Math.max(b.z - s.z, 0) || Math.min(b.z + b.d - s.z, 0), far = Math.hypot(dx, dz);
      if (far < info.radius || far > 1.8) continue;
      const m = info.moves.find((w) => w.jump >= 0 && (w.x * dx + w.z * dz) / far > 0.95);
      if (!m) continue;
      tried.set(b.id, (tried.get(b.id) ?? 0) + 1);
      const path = [...press(m.i, 0.05), ...hold(m.jump, 0.3), ...hold(m.i, 2.2)], t = await play(q, path);
      const few = Math.round(tps / 6); // sliding down very slowly counts as well, and some games do that in small jerks
      let n = 0, i = few;
      for (; i < t.length && n < tps; i++) n = !t[i].on && quiet(t[i]) && Math.abs(t[i].y - t[i - few].y) * 6 < 0.8 ? n + 1 : 0;
      if (n < tps) continue;
      // Climbing and hanging on are fine: then the player stays there without pushing, or can jump off again.
      const here = t[i - 1], until = path.slice(0, i), drop = (await play(q, [...until, ...press(0, 0.8)])).slice(i), hop = (await play(q, [...until, ...press(m.jump, 0.4)])).slice(i);
      if (Math.min(...drop.map((p) => p.y)) < here.y - 0.4 && Math.max(...hop.map((p) => p.y)) < here.y + 0.3) stuck.push({ path: [...fullPath({ from: s.parent, actions: s.actions }), ...until], x: here.x, y: here.y, z: here.z });
    }
  }
  debug('walls', tried.size, 'stuck', stuck.length);
  if (stuck.length >= 2) add('sticky-wall', 'medium', `The player sticks to walls on ${L}`, `Jumping at the wall near ${at(stuck[0])} and holding that direction leaves the player hanging in the air. Letting go makes them fall.`, stuck[0]);

  // ---- hitting a ceiling should end a jump ----
  // The usual mistake: the speed up is kept in a variable of the game's own, and only the floor sets it back to zero. Then the
  // player hangs there for exactly as long as that jump would still have gone up.
  const held = [], speed = (t, k) => (t[k].y - t[k - 1].y) * tps, apart = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 0.5;
  // Going up, and then at once at the same height: when, and for how long?
  const bump = (t) => {
    for (let i = 3; i < t.length; i++) {
      if (t[i].on || Math.abs(t[i].y - t[i - 1].y) > 0.002 || Math.max(speed(t, i - 1), speed(t, i - 2)) < 1) continue;
      let k = i;
      while (k < t.length && !t[k].on && quiet(t[k]) && Math.abs(t[k].y - t[i].y) < 0.02) k++;
      return { at: i, ticks: k - i };
    }
    return null;
  };
  // How strongly is the player pulled down while going up? Low ceilings leave too little of a jump to tell, so look at a free one.
  let pulls;
  const usualPull = () => pulls ??= (async () => {
    const got = [];
    for (const q of jump > 0 ? evenly(all, 8) : []) {
      const t = await play(q, [...press(jump, 0.35), ...hold(0, 0.6)]);
      let best = [0, 0];
      for (let i = 2, from = 2; i < t.length; i++) { if (t[i].on || t[i - 1].on || !quiet(t[i]) || speed(t, i) < 1 || speed(t, i) >= speed(t, i - 1)) from = i + 1; else if (i - from > best[1] - best[0]) best = [from, i]; }
      if (best[1] - best[0] >= 4) got.push(((speed(t, best[0]) - speed(t, best[1])) * tps) / (best[1] - best[0]));
    }
    return middle(got) ?? 0;
  })();
  // A dash keeps the player at the same height as well, so there has to be something above.
  const covered = (p) => info.boxes.some((b) => { const top = p.y + info.height, r = info.radius * 0.8; return top > b.y - 0.25 && top < b.y + b.h && p.y < b.y && p.x + r > b.x && p.x - r < b.x + b.w && (info.flat || (p.z + r > b.z && p.z - r < b.z + b.d)); });
  const hangs = async (own, snap, before, acts) => {
    // Let go of everything at that moment. Whoever still hangs there does not do so because of a button.
    const t = (await own.run(snap, [...acts, ...hold(0, 1.2)])).ticks, c = acts.length - 1, back = Math.max(3, Math.round(tps / 12)); used += t.length;
    if (c < 3 || !t[c] || !covered(t[c]) || t.slice(c - 2, c + 1).some((p) => p.on || !quiet(p))) return;
    const free = c >= back + 3 && t.slice(c - back - 2, c).every((p) => !p.on);
    let k = c;
    while (k < t.length && !t[k].on && quiet(t[k]) && Math.abs(t[k].y - t[c].y) < 0.02) k++;
    const pull = free ? ((speed(t, c - 2 - back) - speed(t, c - 2)) * tps) / back : await usualPull(), rest = speed(t, c - 2) / pull, time = (k - c) / tps; // rest: how long the jump would still have gone up
    if (k === t.length || t[k].on || t[k].y > t[c].y || pull < 3 || time < 0.1 || time < rest * 0.6 || time > rest * 1.5 + 0.08) return;
    held.push({ path: [...before, ...acts, ...hold(0, time)], x: t[k - 1].x, y: t[k - 1].y, z: t[k - 1].z, time });
  };
  const bumps = [...seen.bumps].sort((a, b) => b.ticks - a.ticks);
  for (const n of bumps.filter((n, i) => bumps.slice(0, i).every((o) => apart(o, n))).slice(0, 8)) await hangs(n.d, n.from.snap, fullPath({ from: n.from, actions: [] }), n.actions);
  // Nobody jumps against the underside of a platform by chance very often, so do it on purpose, a bit too late as people do.
  const under = jump > 0 && held.length < 4 ? evenly(info.boxes.filter((b) => b.kind !== 'crumble' && b.w > info.radius && (info.flat || b.d > info.radius)), 40) : [];
  let hits = 0;
  await Promise.all(under.map(async (b) => {
    const gap = (s) => Math.hypot(Math.max(b.x - s.x, s.x - b.x - b.w, 0), info.flat ? 0 : Math.max(b.z - s.z, s.z - b.z - b.d, 0));
    const near = all.filter(({ s }) => s.on !== b.id && b.y > s.y + info.height * 0.3 && b.y < s.y + info.height + 4 && gap(s) < 3).sort((p, q) => gap(p.s) - gap(q.s));
    for (const { s, d: own } of evenly(near.slice(0, 40), 3)) {
      const dx = b.x + b.w / 2 - s.x, dz = info.flat ? 0 : b.z + b.d / 2 - s.z, far = Math.hypot(dx, dz) || 1, m = info.moves.filter((w) => w.jump >= 0).sort((p, q) => q.x * dx + q.z * dz - p.x * dx - p.z * dz)[0];
      for (const wait of !m || gap(s) === 0 && far < 0.5 ? [0] : [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
        if (held.length >= 4) return;
        const go = m?.i ?? 0, acts = [...(wait ? press(go, wait) : []), ...press(m?.jump ?? jump, 0.1), ...hold(m?.jump ?? jump, 0.3), ...hold(go, 0.5)], t = (await own.run(s.snap, acts)).ticks; used += t.length;
        const c = bump(t);
        if (c) hits++;
        if (c && c.ticks > tps * 0.08) await hangs(own, s.snap, fullPath({ from: s.parent, actions: s.actions }), acts.slice(0, c.at + 1));
      }
    }
  }));
  debug('ceilings', bumps.length, 'tried', under.length, 'hit', hits, 'held', held.map((h) => h.time.toFixed(2)).join(' '));
  // In one place only, it may be a narrow gap that the player got stuck in for a moment.
  if (held.some((p, i) => held.slice(i + 1).some((q) => apart(p, q)))) {
    const h = held.reduce((a, b) => (b.time > a.time ? b : a));
    add('sticky-ceiling', 'medium', `The player sticks to ceilings on ${L}`, `Jumping against the underside of something near ${at(h)} leaves the player hanging there for ${h.time.toFixed(2)} seconds, without any button held. That is as long as the jump would still have gone up, so hitting a ceiling probably does not set the upward speed back to zero.`, h, { seconds: +h.time.toFixed(2), places: held.length });
  }

  // ---- a dash should run out in the air ----
  const dashers = info.moves.filter((m) => m.acts?.length && m.jump >= 0), flights = [];
  for (const [k, q] of dashers.length ? evenly(all, 40).entries() : []) {
    if (flights.length >= 2) break;
    const m = dashers[k % dashers.length];
    for (const act of m.acts) {
      const start = [...press(m.i, 0.05), ...hold(m.jump, 0.2)], path = [...start];
      for (let i = 0; i < 24; i++) path.push(...press(act, 0.08), ...hold(m.i, 0.2));
      const t = await play(q, path), step = Math.round(0.08 * tps) + Math.round(0.2 * tps), run = (i) => Math.hypot(t[i].x - t[i - 1].x, t[i].z - t[i - 1].z) * tps;
      let first = null, count = 0, end = 0;
      for (let i = start.length; i + 4 < t.length; i += step) {
        const part = t.slice(i - 1, i + 5);
        if (part.some((p) => p.on || !quiet(p))) { if (count) break; continue; }
        if (Math.max(run(i + 1), run(i + 2), run(i + 3)) < run(i - 1) * 1.35 + 1) continue;
        first ??= t[i];
        if (t[i + 3].y < first.y - 1.5) break; // a slow fall is not flying
        count++; end = i + 3;
      }
      if (count >= 5) flights.push({ path: [...fullPath({ from: q.s.parent, actions: q.s.actions }), ...path.slice(0, end + 1)], x: t[end].x, y: t[end].y, z: t[end].z, count, name: info.actions[plain(act)].split('+').at(-1) });
    }
  }
  debug('flights', flights.length);
  if (flights.length >= 2) add('endless-dash', 'high', `The player can fly on ${L}`, `Pressing ${flights[0].name} again and again in the air works every time. Gremlin did it ${flights[0].count} times in a row without landing.`, flights[0], { count: flights[0].count });

  // ---- every coin should be possible to get without being hurt ----
  if (seen.won && !known.some((f) => f.type === 'unavoidable-hit') && seen.hits.size) {
    const paid = info.things.filter((q) => q.use === 'score' && x.gotCoins.has(q.id) && !seen.unhurt.has(q.id));
    debug('only with a hit', paid.map((q) => q.id), [...x.gotCoins], [...seen.unhurt.keys()]);
    for (const q of paid.slice(0, 2)) {
      const race = {}, heads = (x.all ?? [x]).map((y) => [y, y.spots.filter((s) => (!s.hurts || s.calm > tps * 4) && s.snap !== undefined && s.node)]).filter(([, head]) => head.length);
      const tries = await Promise.all(heads.map(([y, head], i) => search(y.d, { ticks: ticks * (remote ? 0.6 : 2), seed: `${seed}/coin/${i}`, careful: true, stopOnWin: true, race, head, aim: q, want: q.id })));
      for (const r of tries) used += r.used;
      if (tries.some((r) => r.seen.won || r.seen.crash)) continue;
      const note = (x.all ?? [x]).map((y) => y.seen.items.get(q.id)).find(Boolean);
      if (!note) continue;
      add('costly-item', 'medium', `A ${q.kind.replaceAll('_', ' ')} on ${L} always costs health`, `Gremlin got the ${q.kind.replaceAll('_', ' ')} around ${at(q)}, but never without being hurt first. Another ${tries.reduce((s, r) => s + r.used, 0).toLocaleString('en-US')} careful moves found no safe way to it.`, note);
      break;
    }
  }
  return { found, used };
}
