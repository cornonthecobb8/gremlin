// Turns an exploration into findings: what cannot be reached, where you get stuck,
// and how hard each jump is for a person.
import { makeRng, hash } from '../rng.js';
import { fullPath } from './explore.js';
import { FRESH, plain } from './actions.js';

const EASY = 0.8; // good enough, no need to look for an easier way
const LONG_CLIMB = 5; // presses in one move: too many to judge
const HARDEST_MOVES = 600_000; // to find the best moment for the hardest press of a long climb

export const LIMITS_3D = {
  timingError: 0.06, // seconds: typical spread in when people press and release
  unfairClimb: 0.4,  // the same for the hardest press of a move with many presses, where people correct more on the way
  unfairJump: 0.65,  // even the easiest way across works less often than this
  firstLevel: 0.78,  // the same for the very first level, where people are still learning
  firstLate: 0.86,   // or when jumping there only works after running off the edge
  diagonal: 1.15,    // diagonal running this much faster than straight
};
const pct = (x) => `${Math.round(x * 100)}%`;
const at = (n) => `x ${n.x.toFixed(1)}, y ${n.y.toFixed(1)}, z ${n.z.toFixed(1)}`;

export async function assess(x, seed, { first } = {}) {
  const { d } = x, { info } = d, { level, tps } = info, rng = makeRng(hash(`${seed}/${level}/assess`));
  const found = [], name = info.name, L = name ? `Level ${level} (${name})` : `Level ${level}`;
  const add = (type, severity, title, detail, note, evidence = {}) => found.push({ type, severity, level, title: title.replace('$L', L), detail, evidence, actions: fullPath(note), where: note.x === undefined ? null : { x: note.x, y: note.y, z: note.z } });
  const boxes = info.boxes, box = (node) => boxes.find((b) => String(b.id) === node.split('|')[1]);
  const place = (node) => { if (node === 'goal') return 'the goal'; const b = box(node); return b ? `the ${b.kind === 'ground' ? 'platform' : b.kind === 'mover' ? 'moving platform' : b.kind} around x ${(b.x + b.w / 2).toFixed(0)}, y ${(b.y + b.h).toFixed(1)}, z ${(b.z + b.d / 2).toFixed(0)}` : 'somewhere new'; };
  const s = x.seen, spread = LIMITS_3D.timingError * tps, T = tps / 30, len = (n) => Math.round(n * T), moving = boxes.some((b) => b.moving);
  let used = 0;

  // ---- how hard is each move? ----
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const group = (actions) => { const out = []; for (const b of actions) { const a = plain(b); if (out.at(-1)?.a === a) out.at(-1).n++; else out.push({ a, n: 1 }); } return out; };
  const flat = (runs) => { const out = runs.flatMap(({ a, n }) => Array(n).fill(a)); out[0] += FRESH; return out; };
  const settle = Array(len(25)).fill(0);
  // People watch what happens and time the next press by that, so in a long climb the mistakes do not pile up.
  // Such a move is split into parts, one for each press, and only one of them goes wrong at a time.
  const pressing = new Set(info.moves.flatMap((m) => [m.jump, ...(m.acts ?? [])]).filter((i) => i > 0));
  const partsOf = (runs) => { let k = 0; const part = runs.map(({ a }, i) => (pressing.has(a) && !pressing.has(runs[i - 1]?.a) ? ++k : k)); return k >= 3 ? part : part.fill(0); };
  const partCount = (sample) => (partsOf(group(sample.actions)).at(-1) ?? 0) + 1;
  // The same inputs with human timing errors.
  const shaky = (sample, only) => { const runs = group(sample.actions), part = partsOf(runs); return { spot: sample.spot, actions: [...flat(runs.map(({ a, n }, i) => ({ a, n: part[i] === only ? Math.max(1, Math.round(n + gauss() * spread)) : n }))), ...settle] }; };
  // With several copies of the game running, share the work. A copy first has to get to the
  // starting spot, so tries from one spot stay together unless there are a lot of them.
  const crowd = x.crowd ?? [d], known = crowd.map(() => new Map());
  async function snapsOn(i, spots) {
    const have = known[i], need = new Map();
    for (const spot of spots) {
      const base = spot.base ?? spot;
      if (crowd[i] === (base.d ?? d) && base.snap !== undefined) have.set(base, base.snap);
      if (!have.has(spot)) need.set(base, [...(need.get(base) ?? []), spot]);
    }
    for (const [base, list] of need) {
      if (!have.has(base)) {
        const path = fullPath({ from: base.parent, actions: base.actions }), r = await crowd[i].run(0, path, { save: new Set([path.length]) });
        used += path.length;
        // A copy that ends up somewhere else is no use for this spot.
        const t = r.ticks.at(-1), same = !t || (Math.hypot(t.x - base.x, t.y - base.y, t.z - base.z) < 0.05 && t.on === base.on);
        have.set(base, same ? r.saved.get(path.length) : undefined);
      }
      const waits = list.filter((q) => q.wait && !have.has(q));
      if (!waits.length || have.get(base) === undefined) continue;
      const end = Math.max(...waits.map((q) => q.wait)), r = await crowd[i].run(have.get(base), Array(end).fill(0), { save: new Set(waits.map((q) => q.wait)) });
      used += end;
      for (const q of waits) have.set(q, r.saved.get(q.wait));
    }
  }
  async function play(list, to) {
    for (const l of list) used += l.actions.length;
    const work = crowd.map(() => ({ ticks: 0, items: [] })), groups = new Map();
    list.forEach((l, i) => { const b = l.spot.base ?? l.spot; if (!groups.has(b)) groups.set(b, []); groups.get(b).push(i); });
    for (const items of [...groups.values()].sort((a, b) => b.length - a.length)) {
      const parts = Math.min(crowd.length, Math.max(1, Math.floor(items.length / 25)));
      for (let p = 0; p < parts; p++) {
        const w = work.reduce((a, b) => (b.ticks < a.ticks ? b : a));
        for (let k = p; k < items.length; k += parts) { w.items.push(items[k]); w.ticks += list[items[k]].actions.length; }
      }
    }
    const got = Array(list.length).fill(false);
    const over = []; // what a copy could not do, for the copy that found these spots
    const share = async (items, i) => {
      if (!items.length) return;
      await snapsOn(i, new Set(items.map((k) => list[k].spot)));
      const ok = items.filter((k) => known[i].get(list[k].spot) !== undefined);
      if (crowd[i] !== d) over.push(...items.filter((k) => !ok.includes(k)));
      const r = await crowd[i].tries(ok.map((k) => ({ from: known[i].get(list[k].spot), actions: list[k].actions })), to);
      ok.forEach((k, q) => { got[k] = r[q]; });
    };
    await Promise.all(work.map(({ items }, i) => share(items, i)));
    if (over.length) await share(over, crowd.indexOf(d));
    return got;
  }
  // How often does each sample work, out of n shaky tries?
  async function odds(samples, to, n) {
    const got = await play(samples.flatMap((sample) => { const parts = partCount(sample); return Array.from({ length: n }, (_, i) => shaky(sample, i % parts)); }), to);
    return samples.map((_, i) => got.slice(i * n, i * n + n).filter(Boolean).length / n);
  }
  // Nobody stands with only the last bit of a foot on an edge before a jump, so that counts as half as easy.
  const steady = (s) => { const b = box(s.node ?? s.base?.node ?? ''), r = info.radius * 0.2; return !b || b.moving || boxes.some((q) => Math.abs(q.y + q.h - s.y) < 0.1 && s.x > q.x - r && s.x < q.x + q.w + r && s.z > q.z - r && s.z < q.z + q.d + r); };
  const rank = async (samples, to, n) => { const p = await odds(samples, to, n); return samples.map((sample, i) => ({ sample, p: steady(sample.spot) ? p[i] : p[i] / 2 })).sort((a, b) => b.p - a.p); };

  // The easiest known way to make a move. Random play is clumsy, so the best
  // attempts are also tuned: small timing changes are kept when they help.
  const guess = async (e) => { // a quick first estimate
    if (e.ease !== undefined) return e.ease;
    if (e.to.includes('?')) return (e.ease = 1); // no way to check who gets there
    if (e.first) return e.first[0].p;
    e.first = (await rank(e.samples, e.to, 6)).slice(0, 6);
    if (!e.first.length) e.first = [{ p: 0 }];
    return e.first[0].p;
  };
  async function ease(e) {
    if (e.ease !== undefined) return e.ease;
    await guess(e);
    if (e.ease !== undefined) return e.ease;
    let ranked = e.first.filter((r) => r.sample);
    if (!ranked.length) return (e.ease = 0);
    const sort = () => ranked.sort((a, b) => b.p - a.p);
    // Small samples flatter the lucky ones, so measure the best again before trusting them.
    ranked = await rank(ranked.slice(0, 4).map((r) => r.sample), e.to, 24);
    // The first level is judged more strictly, so look longer for an easy way there.
    const easy = first ? 0.92 : EASY, sure = new Set();
    while (ranked[0].p >= easy && !sure.has(ranked[0])) { const r = ranked[0]; sure.add(r); r.p = (await rank([r.sample], e.to, 60))[0].p; sort(); } // no luck, please
    if (ranked[0].p < easy) { ranked.push(...await cleanTries(e, ranked)); sort(); }
    if (ranked[0].p < EASY && moving) { ranked.push(...await cleanTries(e, ranked, true)); sort(); }
    ranked = ranked.slice(0, 4);
    for (let k = 0; k < 12 && ranked[0].p < easy && partCount(ranked[0].sample) === 1; k++) {
      const next = ranked.flatMap((r) => [0, 0, 0].map(() => vary(r.sample))), p = await odds(next, e.to, 8);
      const good = next.filter((_, q) => p[q] >= ranked[0].p);
      if (good.length) { ranked.push(...await rank(good, e.to, 30)); sort(); ranked = ranked.slice(0, 4); }
    }
    e.best = ranked[0].sample;
    // In a long climb every press depends on where the one before it ended up. People watch and adapt, but
    // Gremlin can only repeat the same moments, so it cannot say how hard that is.
    if (partCount(e.best) >= LONG_CLIMB) return (e.ease = EASY);
    if (partCount(e.best) > 1) return (e.ease = await hardest(e));
    e.ease = (await rank([e.best], e.to, 80))[0].p; // measured again, so a lucky streak does not count
    return e.ease;
  }

  // In a move with many presses, the hardest one decides. Try to find a better moment for it.
  async function hardest(e) {
    const limit = used + HARDEST_MOVES;
    // The first presses are played without a mistake, so begin right before the one that is tested.
    const cut = async (sample) => {
      const { spot } = sample, runs = group(sample.actions), part = partsOf(runs), all = flat(runs), before = fullPath({ from: spot.parent, actions: spot.actions }), t = (await d.run(0, [...before, ...all])).ticks;
      used += t.length;
      return Array.from({ length: part.at(-1) + 1 }, (_, k) => {
        const i = part.indexOf(k), n = runs.slice(0, i).reduce((s, q) => s + q.n, 0), at = t[before.length + n - 1], q = at && { parent: spot.parent, actions: [...spot.actions, ...all.slice(0, n)], x: at.x, y: at.y, z: at.z, on: at.on, node: at.node };
        return { spot: n && q ? q : spot, runs: n && q ? runs.slice(i) : runs, late: !!(n && q), part: n && q ? part.slice(i) : part };
      });
    };
    const again = ({ spot, runs, late, part }, k, change) => { const actions = flat(runs.map(({ a, n }, i) => ({ a, n: part[i] === k ? Math.max(1, Math.round(change(n))) : n }))); if (late) actions[0] -= FRESH; return { spot, actions: [...actions, ...settle] }; };
    const share = (got, n) => Array.from({ length: got.length / n }, (_, i) => got.slice(i * n, i * n + n).filter(Boolean).length / n);
    const slip = (n) => n + gauss() * spread, times = (n, fn) => Array.from({ length: n }, fn);
    // How often does it work when one press goes wrong, for each press?
    const score = async (parts, n) => share(await play(parts.flatMap((q, k) => times(n, () => again(q, k, slip))), e.to), n);
    let parts = await cut(e.best), now = await score(parts, 16), p = Math.min(...now);
    for (let round = 0; round < 8 && p < 0.6 && used < limit; round++) {
      // Other moments for the hardest press, each tried with mistakes too. It only helps if the rest does not get harder.
      const k = now.indexOf(p), runs = group(e.best.actions), part = partsOf(runs), from = part.indexOf(k), also = round % 3 === 2 ? k + 1 : k;
      const ideas = times(20, () => runs.map((q, i) => ((part[i] === k || part[i] === also) && rng.next() < 0.7 ? { ...q, n: Math.max(1, q.n + rng.int(len(13)) - len(5)) } : q)));
      const rough = share(await play(ideas.flatMap((l) => times(10, () => again({ ...parts[k], runs: parts[k].late ? l.slice(from) : l }, k, slip))), e.to), 10);
      const good = ideas.map((l, i) => [rough[i], l]).sort((a, b) => b[0] - a[0]).slice(0, 4).filter(([v]) => v >= p);
      for (const [, l] of good) {
        const sample = { ...e.best, actions: flat(l) }, its = await cut(sample), then = await score(its, 16);
        if (Math.min(...then) > p) { e.best = sample; parts = its; now = then; p = Math.min(...then); break; }
      }
      if (process.env.GREMLIN_HARD) console.error('hardest', round, used, 'press', k, 'ideas', good.map(([v]) => v).join(' '), 'now', now.map((v) => v.toFixed(2)).join(' '));
    }
    // Measured again, so that bad luck does not count.
    const low = now.map((v, k) => [v, k]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, k]) => k), sure = share(await play(low.flatMap((k) => times(60, () => again(parts[k], k, slip))), e.to), 60);
    return Math.min(...sure);
  }

  // The same move with slightly different timing.
  function vary(sample) {
    const runs = group(sample.actions), i = rng.int(runs.length);
    runs[i].n = Math.max(1, runs[i].n + rng.int(len(9)) - len(4));
    // Waiting for the right moment first, as people do with moving platforms.
    if (moving && rng.next() < 0.3) { if (runs[0].a === 0) runs[0].n = 1 + rng.int(len(240)); else runs.unshift({ a: 0, n: 1 + rng.int(len(240)) }); }
    return { ...sample, actions: flat(runs) };
  }

  // Still hard? Try it the way a person would: wait for the moment, run straight, jump once, keep holding.
  async function cleanTries(e, ranked, later = false) {
    const target = e.to === 'goal' ? { x: info.goal.x - 0.5, z: info.goal.z - 0.5, w: 1, d: 1 } : box(e.to), from = [], here = (x.nodes.get(e.from)?.spots ?? []).filter(steady);
    // On a long platform most places are too far from the edge to jump from, so also begin at a few that are closer to the target,
    // some right at the edge and some with more room to run.
    const far = (s) => Math.hypot(Math.max(target.x - s.x, s.x - target.x - target.w, 0), Math.max(target.z - s.z, s.z - target.z - target.d, 0)), near = target ? [...here].sort((a, b) => far(a) - far(b)).slice(0, Math.ceil(here.length / 3)) : [];
    const spots = [...new Set([...ranked.slice(0, 2).map((r) => r.sample.spot), ...(here.length ? [0, 0, 0].map(() => rng.pick(here)) : []), ...(near.length ? [0.1, 0.4, 0.7, 1].map((p) => near[Math.round(p * (near.length - 1))]) : [])])];
    if (later) from.push(...await arriveLater(e, spots.slice(0, 2)));
    if (later && !from.length) return [];
    for (const spot of later ? [] : spots) {
      from.push(spot);
      if (!moving) continue;
      // Snapshots of the same spot at different moments, so waiting is not replayed every time.
      const every = len(15), n = 20, base = spot.base ?? spot;
      if (base.snap === undefined) continue;
      const r = await (base.d ?? d).run(base.snap, Array(n * every).fill(0));
      used += r.ticks.length;
      for (let w = every; w <= r.ticks.length; w += every) { const { node, x, y, z } = r.ticks[w - 1]; if (node === e.from) from.push({ base, wait: w, x, y, z, parent: base.parent, actions: [...base.actions, ...Array(w).fill(0)] }); }
    }
    // If the ways found so far press jump more than once, a simple double jump may well be easier.
    const jumps = new Set(info.moves.map((q) => q.jump)), twice = e.samples.some((s) => s.actions.filter((a, i) => jumps.has(plain(a)) && !jumps.has(plain(s.actions[i - 1] ?? 0))).length > 1);
    const list = [];
    for (let i = 0; i < 6000 && list.length < 900; i++) {
      const spot = rng.pick(from), m = rng.pick(info.moves);
      if (target && !box(e.to)?.moving && m.x * (target.x + target.w / 2 - spot.x) + m.z * (target.z + target.d / 2 - spot.z) < 0) continue;
      const run = Array(len(1 + rng.int(26))).fill(m.i);
      const jump = m.jump < 0 || rng.next() < 0.1 ? [] : Array(len(rng.pick([3, 12]))).fill(m.jump);
      if (twice && jump.length && rng.next() < 0.5) jump.push(...Array(len(2 + rng.int(20))).fill(m.i), ...Array(len(rng.pick([3, 12]))).fill(m.jump));
      const act = m.acts?.length && rng.next() < 0.4 ? [...Array(rng.int(len(12))).fill(m.i), ...Array(len(3)).fill(rng.pick(m.acts))] : [];
      // After a high jump, people keep holding the direction for as long as they are in the air.
      list.push({ spot, actions: [...run, ...jump, ...act, ...Array(len(rng.pick([16, 16, 28, 42]))).fill(m.i)] });
    }
    for (const l of list) l.actions[0] += FRESH;
    const ok = await play(list.map((l) => ({ spot: l.spot, actions: [...l.actions, ...settle] })), e.to), clean = list.filter((_, i) => ok[i]);
    if (!clean.length) return [];
    const pick = clean.length > 60 ? Array.from({ length: 60 }, () => rng.pick(clean)) : clean;
    return rank((await rank(pick, e.to, 6)).slice(0, 6).map((r) => r.sample), e.to, 30);
  }

  // Some platforms do not let you wait for the next one to come by, because they crumble. Then people
  // wait on the platform before it. So get here again, but later.
  async function arriveLater(e, spots) {
    const out = [], every = len(15), n = 20;
    for (const spot of spots) {
      const base = spot.base ?? spot, path = fullPath({ from: base.parent, actions: base.actions }), r = await d.run(0, path), t = r.ticks;
      used += t.length;
      const calm = (k) => t[k].on && t[k].node !== e.from && !box(t[k].node)?.moving;
      let j = t.length - 1;
      while (j > 0 && !(calm(j) && Math.hypot(t[j].x - t[j - 1].x, t[j].z - t[j - 1].z) < 1e-4)) j--;
      if (j <= 0) { j = t.length - 1; while (j > 0 && !calm(j)) j--; }
      if (j <= 0 || j + 1 >= path.length) continue;
      const waits = Array.from({ length: n }, (_, i) => (i + 1) * every);
      await Promise.all(crowd.map(async (c, i) => {
        for (let k = i; k < n; k += crowd.length) {
          const actions = [...path.slice(0, j + 1), ...Array(waits[k]).fill(0), plain(path[j + 1]) + FRESH, ...path.slice(j + 2)], q = (await c.run(0, actions)).ticks.at(-1);
          used += actions.length;
          if (q?.node === e.from && q.status === 'playing') out.push({ order: k, parent: null, actions, x: q.x, y: q.y, z: q.z, on: q.on, node: q.node });
        }
      }));
    }
    return out.sort((a, b) => a.order - b.order || a.actions.length - b.actions.length);
  }

  // At which moments does pressing jump work, and has the player run off the edge by then?
  async function whenToJump(e) {
    const runs = group(e.best.actions), j = runs.findIndex(({ a }) => pressing.has(a)), b = box(e.from);
    if (j < 1 || !b) return null;
    const before = runs[j - 1], list = [];
    for (let n = Math.max(1, before.n - tps); n <= before.n + tps; n++) list.push(n);
    const actions = (n) => [...flat(runs.map((r, i) => (i === j - 1 ? { ...r, n } : r))), ...settle], ok = await play(list.map((n) => ({ spot: e.best.spot, actions: actions(n) })), e.to);
    let k = list.indexOf(before.n), from = k, to = k;
    if (!ok[k]) return null;
    while (ok[from - 1]) from--;
    while (ok[to + 1]) to++;
    const lead = runs.slice(0, j - 1).reduce((s, r) => s + r.n, 0) + list[from], own = e.best.spot.d ?? e.best.spot.base?.d ?? d, base = e.best.spot.base ?? e.best.spot;
    const then = [...Array(e.best.spot.wait ?? 0).fill(0), ...actions(list[from]).slice(0, lead)], kept = base.snap !== undefined; // some spots were never saved, so walk there from the start
    const t = (await (kept ? own.run(base.snap, then) : d.run(0, [...fullPath({ from: base.parent, actions: base.actions }), ...then]))).ticks.at(-1);
    used += kept ? then.length : base.actions.length + then.length;
    return { seconds: (to - from + 1) / tps, late: !!t && (t.x < b.x || t.x > b.x + b.w || (!info.flat && (t.z < b.z || t.z > b.z + b.d))) };
  }

  // ---- easiest route to the goal ----
  const out = new Map();
  for (const e of x.edges.values()) { if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e); }
  async function cheapest() {
    const cost = new Map([[x.home, 0]]), via = new Map(), open = new Set([x.home]), closed = new Set(), route = [];
    while (open.size) {
      const n = [...open].reduce((a, b) => (cost.get(b) < cost.get(a) ? b : a));
      open.delete(n); closed.add(n);
      if (n === 'goal') break;
      for (const e of out.get(n) ?? []) {
        if (closed.has(e.to)) continue;
        // An untuned jump may well turn out easier, so give it the benefit of the doubt.
        const p = e.ease ?? Math.min(1, await guess(e) + 0.5), c = cost.get(n) - Math.log(Math.max(0.005, p)) + 0.02;
        if (c < (cost.get(e.to) ?? Infinity)) { cost.set(e.to, c); via.set(e.to, e); open.add(e.to); }
      }
    }
    for (let n = 'goal'; via.has(n); n = via.get(n).from) route.unshift(via.get(n));
    return route;
  }
  // Tuning is slow, so only do it for jumps that are on the best route, until the route stops changing.
  const tuned = async () => { let route = await cheapest(); while (route.some((e) => e.ease === undefined)) { for (const e of route) await ease(e); route = await cheapest(); } return route; };
  let route = await tuned();
  // Before calling a jump hard, make sure that it exists at all: at least one of the ways found has to work again
  // from the very start of the level. Otherwise the search only thought it got there.
  async function real(e) {
    if (e.real !== undefined) return e.real;
    for (const { spot, actions } of [e.best && { ...e.best }, ...(e.first ?? []).map((r) => r.sample), ...e.samples].filter(Boolean).slice(0, 8)) {
      const base = spot.base ?? spot, before = [...fullPath({ from: base.parent, actions: base.actions }), ...Array(spot.wait ?? 0).fill(0)], r = await d.run(0, [...before, ...actions, ...settle]);
      used += r.ticks.length;
      if (r.ticks.slice(before.length).some((t) => (e.to === 'goal' ? t.status === 'won' : t.on && t.node === e.to))) return (e.real = true);
    }
    return (e.real = false);
  }
  for (let k = 0; k < 6; k++) {
    let gone = false;
    for (const e of route.filter((q) => q.ease < (first ? LIMITS_3D.firstLate : LIMITS_3D.unfairJump))) if (!await real(e)) { gone = true; out.set(e.from, out.get(e.from).filter((q) => q !== e)); if (process.env.GREMLIN_DEBUG) console.error('NOT REAL', level, e.from, e.to, e.samples.length); }
    if (!gone) break;
    const next = await tuned();
    if (!next.length) { route = route.filter((e) => e.real !== false); break; } // no other way is known, so nothing can be said about this one
    route = next;
  }

  // Before calling a jump hard, look for a detour. Random play may never have tried to get there from a platform
  // close by, or only tried it badly.
  for (let k = 0; k < 3; k++) {
    let more = false;
    for (const e of route.filter((q) => q.ease < (first ? LIMITS_3D.firstLate : LIMITS_3D.unfairJump))) {
      const to = e.to === 'goal' ? { x: info.goal.x - 0.5, z: info.goal.z - 0.5, w: 1, d: 1 } : box(e.to), state = (n) => n.slice(0, n.lastIndexOf('|') + 1), gap = (a) => Math.hypot(Math.max(to.x - a.x - a.w, a.x - to.x - to.w, 0), Math.max(to.z - a.z - a.d, a.z - to.z - to.d, 0));
      if (!to || (e.to !== 'goal' && state(e.from) !== state(e.to))) continue;
      const others = [...x.nodes.keys()].filter((n) => n !== e.from && n !== e.to && state(n) === state(e.from) && box(n) && gap(box(n)) < 10 && (out.get(n) ?? []).find((q) => q.to === e.to)?.ease === undefined).sort((a, b) => gap(box(a)) - gap(box(b)));
      for (const n of others.slice(0, 2)) {
        const known = (out.get(n) ?? []).find((q) => q.to === e.to);
        if (known) { if (await ease(known) > e.ease) more = true; continue; }
        const q = { from: n, to: e.to, samples: [] }, ways = await cleanTries(q, []);
        if (!ways.length || ways[0].p <= e.ease) continue;
        q.samples = ways.map((r) => r.sample); q.first = ways; more = true;
        if (!out.has(n)) out.set(n, []);
        out.get(n).push(q);
      }
    }
    if (!more) break;
    route = await tuned();
  }

  if (process.env.GREMLIN_DEBUG) for (const e of route) console.error('ROUTE', level, e.from, '->', e.to, 'works', e.ease, e.best && `from ${e.best.spot.x.toFixed(1)},${e.best.spot.y.toFixed(1)} wait ${e.best.spot.wait ?? 0} ${group(e.best.actions).map(({ a, n }) => `${info.actions[plain(a)]}*${n}`).join(' ')}`);

  // ---- findings ----
  const pos = ({ x, y, z }) => ({ x, y, z }), root = { from: null, actions: x.spots[0].actions, ...pos(x.spots[0]) };
  const spotNote = (spot) => ({ from: spot.parent, actions: spot.actions, ...pos(spot) });

  if (s.crash) add('crash', 'high', 'The game crashes on $L', `The game threw an error right after "${s.crash.action}": ${s.crash.message}. Source: ${s.crash.at}.`, s.crash);
  for (const e of [...s.errors.values()].sort((a, b) => b.n - a.n).slice(0, 8)) add('script-error', 'high', 'The game reports an error on $L', `${e.message} Source: ${e.at}. It happened in ${e.n} attempts.`, e, { times: e.n });
  if (s.badNumber) add('bad-number', 'high', 'The player position breaks on $L', 'The position or health became something that is not a number.', s.badNumber);
  if (s.below) add('falls-forever', 'high', 'You can fall forever on $L', `The player fell far below the level without dying, from ${at(s.below)}.`, s.below);

  if (!s.won && !s.crash && !x.endless) {
    const c = x.closest, up = c.goal ? c.goal.y - c.y : 0;
    add('impossible', 'high', '$L seems impossible to finish', `Gremlin explored ${x.cells} spots with ${x.used.toLocaleString('en-US')} moves and never reached the goal. The closest it could stand was ${c.d.toFixed(1)} m away${up > 0.3 ? `, with the goal ${up.toFixed(1)} m higher up` : ''}.`, spotNote(c.spot), { spots: x.cells, closest: c.d });
  }
  const missed = s.crash ? [] : [...x.coins].filter(([id]) => !x.gotCoins.has(id));
  if (!s.won && missed.length > 1) { const [[, c]] = missed; add('unreachable-item', 'medium', `${missed.length} things to collect on $L seem impossible to reach`, `Nothing Gremlin tried touched them. ${x.endless ? '' : 'That may have the same cause as not getting to the goal. '}One of them is the ${c.kind} at ${at(c)}.`, root, { at: { x: c.x, y: c.y, z: c.z } }); } else for (const [, c] of missed) add('unreachable-item', 'medium', `A ${c.kind} on $L seems impossible to reach`, `Nothing Gremlin tried touched the ${c.kind} at ${at(c)}.`, root, { at: { x: c.x, y: c.y, z: c.z } });

  // Places with no way on and no way to die, while the rest of the level can be finished.
  if (s.won) {
    const good = new Set(['goal']);
    const links = [...(x.links ?? [...x.edges.values()].map((e) => [e.from, e.to])), ...(x.wakes ?? [...x.deaths].flatMap(([n, tos]) => [...tos].map((t) => [n, t])))];
    for (let grew = true; grew;) {
      grew = false;
      for (const [from, to] of links) if (good.has(to) && !good.has(from)) { good.add(from); grew = true; }
    }
    // Every search that has been there knows some spots. Few tries prove nothing, so go back and try hard to get out.
    const lost = new Map();
    for (const y of x.all ?? [x]) for (const [n, v] of y.nodes) {
      if (good.has(n) || n.includes('?')) continue;
      const spots = v.spots.filter((q) => q.snap !== undefined), old = lost.get(n) ?? { tries: 0, spots: [] };
      lost.set(n, { tries: old.tries + v.tries, spots: old.spots.length ? old.spots : spots, d: old.spots.length ? old.d : y.d });
    }
    for (const [n, v] of [...lost].filter(([, v]) => v.spots.length).sort((a, b) => b[1].tries - a[1].tries).slice(0, 8)) {
      let out = false;
      const TRIES = 80;
      for (let k = 0; k < TRIES && !out; k++) {
        const path = [], one = rng.pick(info.moves);
        while (path.length < 5 * tps) {
          const m = rng.next() < 0.5 ? one : rng.pick(info.moves), jump = m.jump >= 0 && rng.next() < 0.7;
          path.push(...Array(1 + rng.int(len(16))).fill(m.i), ...(jump ? Array(len(rng.pick([2, 6, 12]))).fill(m.jump) : []), ...(m.acts?.length && rng.next() < 0.3 ? [...Array(rng.int(len(10))).fill(m.i), ...Array(len(3)).fill(rng.pick(m.acts))] : []), ...Array(1 + rng.int(len(16))).fill(rng.next() < 0.3 ? 0 : m.i));
        }
        path[0] += FRESH;
        const spot = rng.pick(v.spots), r = await v.d.run(spot.snap, path);
        used += r.ticks.length;
        out = !!r.crash || r.ticks.some((t) => good.has(t.node) || t.status !== 'playing' || t.events.some((e) => e.type === 'respawn'));
      }
      if (out) continue;
      add('trap', 'high', 'You can get stuck forever on $L', `Once the player is on ${place(n)}, there is no way out and nothing there kills them. Gremlin tried ${v.tries + TRIES} times.`, spotNote(v.spots[0]), { tries: v.tries + TRIES });
      break;
    }
    const limit = (e) => (e.best && partCount(e.best) > 1 ? LIMITS_3D.unfairClimb : LIMITS_3D.unfairJump), hard = route.filter((e) => e.ease < limit(e));
    if (first) for (const e of route) {
      if (hard.includes(e) || e.ease >= LIMITS_3D.firstLate || !e.best || partCount(e.best) > 1 || box(e.to)?.moving || box(e.from)?.moving) continue;
      const w = await whenToJump(e);
      if (process.env.GREMLIN_DEBUG) console.error('FIRST', level, e.from, e.to, pct(e.ease), JSON.stringify(w));
      if (!w || (e.ease >= LIMITS_3D.firstLevel && !w.late)) continue;
      add('hard-start', 'medium', 'The first level already has a very hard jump', `Getting from ${place(e.from)} to ${place(e.to)} worked ${pct(e.ease)} of the time with normal human timing errors, even using the easiest way Gremlin found. ${w.late ? `It only works when the player has already run past the edge before pressing jump, and there are just ${w.seconds.toFixed(2)} seconds to do that.` : `There are just ${w.seconds.toFixed(2)} seconds in which pressing jump works.`} People are still learning the controls here.`, { from: e.best.spot, actions: e.best.actions }, { success: e.ease, seconds: w.seconds, late: w.late });
      break;
    }
    for (const e of hard) add('unfair-jump', 'medium', 'A jump on $L needs near-perfect timing', `Getting from ${place(e.from)} to ${place(e.to)} worked ${pct(e.ease)} of the time with normal human timing errors, even using the easiest way Gremlin found. The level cannot be finished more easily another way.`, { from: e.best.spot, actions: e.best.actions }, { success: e.ease, to: box(e.to) && { x: box(e.to).x, y: box(e.to).y + box(e.to).h, z: box(e.to).z, w: box(e.to).w, d: box(e.to).d } });
  }
  if (s.noKeyWin && x.nodes.size) add('skip', 'medium', `You can finish $L without the ${s.noKeyWin.skipped}`, `The level has a ${s.noKeyWin.skipped}, but Gremlin reached the goal without ever ${s.noKeyWin.skipped === 'key' ? 'picking it up' : 'using it'}.`, s.noKeyWin);
  // Fans and updrafts hold the player up on purpose, also when no button is pressed, but only in one place.
  const windy = async (note) => {
    const path = fullPath(note), held = async (acts) => { const t = (await d.run(0, [...path, ...acts])).ticks.slice(path.length); used += path.length + acts.length; return t.length >= acts.length && t.every((q) => !q.on && q.status === 'playing' && q.y > note.y - 0.8); };
    // Wind lifts at a steady speed. In a jump, the player gets slower on the way up.
    const t = (await d.run(0, path)).ticks.slice(-2 * tps); used += path.length;
    let steady = 0;
    for (let i = 2; i < t.length; i++) { const up = t[i].y - t[i - 1].y; steady = !t[i].on && up > 0.01 && Math.abs(up - (t[i - 1].y - t[i - 2].y)) < 1e-3 ? steady + 1 : 0; if (steady > tps / 6) return true; }
    return await held([FRESH, ...Array(tps - 1).fill(0)]) && !await held(Array(3 * tps).fill(plain(path.at(-1))));
  };
  if (s.hover && !await windy(s.hover)) add('hover', 'high', 'The player can hang in the air on $L', `The player stayed at the same height near ${at(s.hover)} without standing on anything.`, s.hover);
  if (s.farm) add('score-farm', 'medium', 'Coins can be collected again on $L', `The same coin (${s.farm.source}) paid out twice in one attempt, so points are endless.`, s.farm, { item: s.farm.source });
  if (s.quickHits) add('multi-hit', 'high', 'One touch can take several hits on $L', `The ${s.quickHits.by} hurt the player twice within ${(s.quickHits.gap / tps).toFixed(2)} s, with no time to get away.`, s.quickHits, { by: s.quickHits.by, ticks: s.quickHits.gap });
  for (const [n, note] of s.badRespawn) if (note) add('bad-respawn', 'high', 'Respawning kills you on $L', `After dying, the player wakes up at ${at(note)} (${n ? `checkpoint ${n}` : 'the start'}) and gets hurt again within 2 seconds without touching anything.`, note);
  const thin = [...s.through.values()].filter((v) => v.n >= 3).sort((a, b) => b.n - a.n);
  for (const v of thin.slice(0, 1)) add('through-floor', 'high', 'You can fall through a floor on $L', `The player passed straight through the ${v.kind === 'ground' ? 'platform' : v.kind} with its top at y ${v.top.toFixed(1)}, near x ${v.x.toFixed(1)}, z ${v.z.toFixed(1)}. It happened ${v.n} times${thin.length > 1 ? `, and ${thin.length - 1} more like it` : ''}.`, v, { times: v.n });
  for (const [id, v] of s.inside) if (!s.through.has(id) && v.n >= 2) add('inside-wall', 'medium', 'You can get inside something solid on $L', `The player ended up inside the ${v.kind} near ${at(v)}, ${v.n} times.`, v, { times: v.n });

  if (s.teleport && !s.through.size) add('teleport', 'high', 'The player can be flung sideways on $L', `The player moved ${s.teleport.far.toFixed(1)} m in a single tick, near ${at(s.teleport)}.`, s.teleport, { distance: s.teleport.far });

  // Typical top speed in each direction.
  for (const v of x.speeds.values()) v.v = v.all.sort((a, b) => a - b)[Math.floor(v.all.length * 0.5)];
  const straight = ['n', 'e', 's', 'w'].map((d) => x.speeds.get(d)).filter(Boolean), diagonal = ['ne', 'nw', 'se', 'sw'].map((d) => x.speeds.get(d)).filter(Boolean);
  const a = Math.max(0, ...straight.map((v) => v.v));
  if (!info.flat && straight.length >= 2 && diagonal.length && a > 0.5) {
    const  top = diagonal.reduce((p, q) => (q.v > p.v ? q : p));
    if (top.v / a >= LIMITS_3D.diagonal) add('diagonal-speed', 'medium', 'Running diagonally is faster', `Running straight reaches ${a.toFixed(1)} m/s, but diagonally it is ${top.v.toFixed(1)} m/s (${pct(top.v / a - 1)} faster).`, top, { straight: a, diagonal: top.v });
  }
  return {
    route,
    findings: found,
    summary: {
      level, name: name ?? '', unit: info.unit ?? 1, flat: !!info.flat, won: !!s.won, ...(x.endless && !s.won && { endless: true }), seconds: s.won ? s.won.ticks / tps : null, spots: x.cells, moves: x.used + used,
      coins: `${x.gotCoins.size}/${x.coins.size}`, chance: route.length ? route.reduce((p, e) => p * e.ease, 1) : null,
      jumps: route.map((e) => ({ from: place(e.from), to: place(e.to), success: e.ease })),
      ...(info.sees && { reads: { player: info.player, goal: info.goal && at(info.goal), health: null, score: null, ...Object.fromEntries(info.sees.map((s) => s.split(/: (.*)/s).slice(0, 2))), items: x.coins.size, keys: info.things.filter((q) => q.use === 'key').length } }),
    },
  };
}
