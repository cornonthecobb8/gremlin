// How the level is laid out, judged along the way to the goal: long stretches with nothing in them,
// walls between the camera and the player, and checkpoints in places where they do not help.
import { fullPath, inside } from './explore.js';

const EMPTY = 6;    // seconds of plain running with nothing to do or see
const REACH = 5;    // meters: closer than this, something counts as part of the scene
const HIDDEN = 1.5; // seconds in a row that a wall hides the player
const r1 = (x) => x.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`;

export async function layout(x) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const found = [], marks = info.marks ?? [];
  let used = 0;
  const debug = {};
  if (!seen.won || seen.crash) return { found, used };
  const best = fullPath(seen.won), r = await d.run(0, best, { film: true }), t = r.ticks;
  used += t.length;
  const add = (type, severity, title, detail, i, evidence = {}) => found.push({ type, severity, level: info.level, title, detail, evidence, actions: best.slice(0, i + 1), where: { x: t[i].x, y: t[i].y, z: t[i].z } });
  if (t.length < tps) return { found, used };

  // ---- long stretches with nothing in them ----
  // Counted in meters, because bots dawdle. People run.
  const movers = new Set(info.boxes.filter((b) => b.moving).map((b) => b.id));
  const speeds = t.slice(1).map((p, i) => Math.hypot(p.x - t[i].x, p.z - t[i].z) * tps).filter((v, i) => t[i].on && !movers.has(t[i].on) && v > 0.5).sort((a, b) => a - b), top = speeds[Math.floor(speeds.length * 0.9)] ?? 0;
  const apart = (p, q) => Math.hypot(p.x - q.x, p.z - q.z), beside = (b, p) => Math.hypot(Math.max(b.x - p.x, p.x - b.x - b.w, 0), Math.max(b.z - p.z, p.z - b.z - b.d, 0));
  const still = info.boxes.filter((b) => !b.moving), under = (p) => still.some((b) => beside(b, p) < 0.1 && Math.abs(b.y + b.h - p.y) < 0.4);
  const lively = (p, i) => {
    if (info.things.some((q) => apart(q, p) < REACH && Math.abs(q.y - p.y) < 8) || (info.goal && apart(info.goal, p) < REACH)) return true;
    if (marks.some((m) => !m.moving && beside(m, p) < REACH && Math.abs(m.y - p.y) < 8)) return true;
    return t[i].film.boxes.some(([, bx, by, bz, w, , dd]) => beside({ x: bx, z: bz, w, d: dd }, p) < REACH && Math.abs(by - p.y) < 8);
  };
  // Steps, gaps, walls and roofs are something to look at too.
  const plainFloor = (p) => {
    for (const [dx, dz] of info.flat ? [[0, 0], [2, 0], [-2, 0]] : [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (!dx && !dz && !under({ x: p.x, y: p.y, z: p.z })) return false;
    return !still.some((b) => beside(b, p) < 2.5 && b.y + b.h > p.y + 0.4 && b.y < p.y + 6);
  };
  if (top > 1) {
    let from = 0, worst = null, floor = null;
    const every = Math.max(1, Math.round(tps / 10));
    for (let i = 0; i < t.length; i += every) {
      const p = t[i], quiet = p.on ? !lively(p, i) && plainFloor(p) && (floor === null || Math.abs(p.y - floor) < 0.3) : floor !== null && under({ x: p.x, y: floor, z: p.z }) && !lively(p, i);
      if (p.on) floor = p.y;
      if (!quiet || p.events.length) { from = i; continue; }
      const far = apart(p, t[from]);
      if (!worst || far > worst.far) worst = { far, from, to: i };
    }
    if (worst && worst.far / top >= EMPTY) add('empty-stretch', 'low', `A long part of ${L} is empty`, `From ${at(t[worst.from])} to ${at(t[worst.to])} there is nothing to do, avoid or collect. Running through it takes ${Math.round(worst.far / top)} seconds.`, worst.to, { seconds: worst.far / top, meters: worst.far });
  }

  // ---- dangerous side paths that lead to nothing ----
  const risky = [...marks.filter((m) => m.use === 'hazard'), ...info.boxes.filter((b) => b.kind === 'crumble')].map((m) => ({ m, x: m.x + m.w / 2, y: m.y, z: m.z + m.d / 2 }));
  const every = Math.max(1, Math.round(tps / 10)), way = t.filter((_, i) => i % every === 0), spots = (x.all ?? [x]).flatMap((y) => y.spots).filter((s) => s.node);
  const tight = (p, q, far, tall) => apart(p, q) < far && Math.abs(p.y - q.y) < tall;
  // Far from the way to the goal, but the player can get there. What lies under the way is there to catch those who fall.
  const aside = risky.filter((h) => !way.some((p) => tight(h, p, 4, 3) || (apart(h, p) < 2 && p.y > h.y)) && spots.some((s) => tight(h, s, 3.5, 2.5)));
  const groups = [];
  for (const h of aside) { const near = groups.filter((g) => g.some((q) => tight(h, q, 12, 4))); groups.push([h, ...near.flat()]); for (const g of near) groups.splice(groups.indexOf(g), 1); }
  const rewards = [...info.things, ...marks.filter((m) => m.use !== 'hazard').map((m) => ({ x: m.x + m.w / 2, y: m.y, z: m.z + m.d / 2 })), ...(info.goal ? [info.goal] : [])].filter((q) => !way.some((p) => tight(q, p, 3, 3))); // what lies on the way is no reward for leaving it
  const poor = groups.filter((g) => g.length >= 2 && g.some((h) => !way.some((p) => tight(h, p, 6, 3))) && !g.some((h) => rewards.some((q) => tight(h, q, 14, 5)))).sort((a, b) => b.length - a.length)[0];
  if (poor) {
    const s = spots.filter((q) => poor.some((h) => tight(h, q, 3.5, 2.5))).sort((a, b) => fullPath({ from: a.parent, actions: a.actions }).length - fullPath({ from: b.parent, actions: b.actions }).length)[0], kinds = [...new Set(poor.map((h) => h.m.kind))].slice(0, 3).join(', ').replaceAll('_', ' ');
    found.push({ type: 'no-reward', severity: 'low', level: info.level, title: `A dangerous side path on ${L} leads to nothing`, detail: `There are ${poor.length} dangers (${kinds}) around ${at(poor[0])}, away from the way to the goal. But Gremlin sees nothing to collect there.`, evidence: { dangers: poor.length }, actions: fullPath({ from: s.parent, actions: s.actions }), where: null });
  }

  // ---- can you see the player? ----
  const walls = info.boxes.filter((b) => b.opaque && b.exact !== false && !b.moving);
  if (walls.length && t.some((p) => p.film.eye)) {
    const cut = (b, a, c) => { // does the line from a to c go through this box?
      let lo = 0, hi = 1;
      for (const [k, s] of [['x', 'w'], ['y', 'h'], ['z', 'd']]) {
        const v = c[k] - a[k], p = b[k] - a[k], q = p + b[s];
        if (Math.abs(v) < 1e-9) { if (p > 0 || q < 0) return false; continue; }
        lo = Math.max(lo, Math.min(p / v, q / v)); hi = Math.min(hi, Math.max(p / v, q / v));
      }
      return hi - lo > 1e-6;
    };
    let from = -1, worst = null;
    const every = Math.max(1, Math.round(tps / 15));
    for (let i = 0; i < t.length; i += every) {
      const p = t[i], [ex, ey, ez] = p.film.eye ?? [NaN], eye = { x: ex, y: ey, z: ez }, far = Math.hypot(ex - p.x, ey - p.y, ez - p.z);
      let wall = null;
      const gone = p.off ? p.off.split(',') : [];
      const hidden = far > 2 && [0.15, 0.55, 0.95].every((k) => { const body = { x: p.x, y: p.y + info.height * k, z: p.z }, b = walls.find((q) => cut(q, eye, body) && !gone.includes(String(q.id))); wall ??= b; return b; });
      if (!hidden) { from = -1; continue; }
      if (from < 0) from = i;
      if (!worst || i - from > worst.to - worst.from) worst = { from, to: i, wall };
    }
    if (worst && (worst.to - worst.from) / tps >= HIDDEN) add('hidden-player', 'medium', `A wall hides the player on ${L}`, `On the way to the goal, the camera cannot see the player for ${r1((worst.to - worst.from) / tps)} seconds in a row, near ${at(t[worst.to])}. The ${worst.wall.kind === 'ground' ? 'wall' : worst.wall.kind} around x ${r1(worst.wall.x + worst.wall.w / 2)}, z ${r1(worst.wall.z + worst.wall.d / 2)} is in between.`, worst.to, { seconds: (worst.to - worst.from) / tps });
  }

  // ---- checkpoints where they do not help ----
  const flags = marks.filter((m) => m.use === 'checkpoint' && !m.moving);
  if (flags.length && top > 1) {
    // Meters to run (or jump, or ride) between one flag and the next, on the way to the goal.
    const path = [0];
    for (let i = 1; i < t.length; i++) { const step = Math.hypot(t[i].x - t[i - 1].x, t[i].y - t[i - 1].y, t[i].z - t[i - 1].z); path.push(path[i - 1] + (step < 2 ? step : 0)); }
    const stops = [{ i: 0, name: 'the start' }];
    for (const m of flags) {
      // The fastest run may pass right beside a flag without touching it.
      const i = t.findIndex((p) => inside(m, p, info) || beside(m, p) + Math.abs(m.y - p.y) < 3.5);
      if (i >= 0) stops.push({ i, m, name: `the checkpoint around ${at({ x: m.x + m.w / 2, y: m.y, z: m.z + m.d / 2 })}` });
    }
    stops.sort((a, b) => a.i - b.i);
    stops.push({ i: t.length - 1, name: 'the goal' });
    const legs = stops.slice(1).map((s, k) => {
      const a = stops[k], part = t.slice(a.i, s.i + 1);
      // How many places on this part can kill? Jumps over nothing, and hazards passed closely.
      let risks = 0, over = false;
      for (const p of part) { const v = !p.on && !still.some((b) => beside(b, p) < 0.1 && b.y < p.y); if (v && !over) risks++; over = v; }
      risks += marks.filter((m) => m.use === 'hazard' && !m.moving && part.some((p) => beside(m, p) < 1.5 && Math.abs(m.y - p.y) < 3)).length;
      // Fetching a key takes a while. That is not the fault of a checkpoint.
      const opens = (q) => q.node.split('|')[0], errand = opens(t[a.i]) !== opens(t[s.i]);
      return { from: a, to: s, errand, seconds: Math.min((path[s.i] - path[a.i]) / top, (s.i - a.i) / tps), risks };
    });
    debug.legs = legs.map((l) => `${l.to.name} ${r1(l.seconds)}s ${l.risks} risks`);
    const total = legs.reduce((s, l) => s + l.seconds, 0), early = legs.find((l) => l.to.m && l.seconds < 3.5 && l.risks <= 2), long = legs.reduce((a, b) => (b.seconds > a.seconds ? b : a));
    if (early && legs.indexOf(long) > legs.indexOf(early) && !long.errand && long.seconds >= 8 && long.seconds > total * 0.4 && long.risks >= 3) add('checkpoint-place', 'low', `A checkpoint on ${L} is in the wrong place`, `${early.to.name[0].toUpperCase()}${early.to.name.slice(1)} is only ${r1(early.seconds)} seconds from ${early.from.name}. But from ${long.from.name} to ${long.to.name} takes at least ${Math.round(long.seconds)} seconds, with ${long.risks} dangerous places and no checkpoint.`, early.to.i, { early: early.seconds, long: long.seconds, risks: long.risks });
  }
  return { found, used, debug };
}
