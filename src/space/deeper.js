// Checks that need their own searches: can you still finish after dying, can you
// finish without getting hurt, and how long do platforms keep you waiting?
import { search, fullPath, world } from './explore.js';

const WAIT = 12, SLOW = 12, WITH_RIDE = 16; // seconds

const near = (b) => `x ${(b.x + b.w / 2).toFixed(0)}, y ${(b.y + b.h).toFixed(1)}, z ${(b.z + b.d / 2).toFixed(0)}`;
const near2 = (b) => `x ${(b.x + b.w / 2).toFixed(0)}, y ${b.y.toFixed(1)}, z ${(b.z + b.d / 2).toFixed(0)}`; // for things that stand on the floor
const split = (s) => s.split(',').filter(Boolean);

export async function deeper(x, route, open, { ticks, seed, remote }) {
  const { d, seen } = x, { info } = d, found = [], L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const add = (type, severity, title, detail, actions, evidence = {}, where = null) => found.push({ type, severity, level: info.level, title, detail, evidence, actions, where });
  if (!seen.won || seen.crash) return { found, used: 0 };
  let used = 0;
  // Extra searches run a few at a time when the game is in another engine.
  const hunt = async (options) => { const own = await open(); try { const r = await search(own, options); used += r.used; return r; } finally { own.close(); } };
  const attempts = async (options, n) => {
    const race = {}; // the first one to finish stops the others
    if (remote) return Promise.all(Array.from({ length: n }, (_, i) => hunt({ ...options, race, seed: `${options.seed}/${i}` })));
    const all = [];
    for (let i = 0; i < n; i++) { all.push(await hunt({ ...options, seed: `${options.seed}/${i}` })); if (all.at(-1).seen.won) break; }
    return all;
  };

  // ---- a key that was picked up should still open its door after dying ----
  // A lost key cannot be seen in the state of the world: the item is gone either way. So go and try the door.
  const goodBudget = Math.min(ticks, Math.max(ticks * 0.25, (seen.firstWin ?? 0) * 6));
  const keys = new Set(info.things.filter((q) => q.use === 'key').map((q) => String(q.id))), missing = (t) => split(info.start.left).filter((i) => keys.has(i) && !split(t.left).includes(i));
  let lostKey = false;
  if (keys.size) {
    const runs = [];
    let winner = null;
    for (const w of seen.wins.slice(0, 6)) { const r = await d.run(0, fullPath(w)); used += r.ticks.length; if (r.ticks.length && missing(r.ticks.at(-1)).length) { runs.push(r.ticks); winner ??= fullPath(w); } }
    // The door: something solid that every winning run walked through after picking up the key.
    const within = (b, p, more = 0) => p.x > b.x - more && p.x < b.x + b.w + more && (info.flat || (p.z > b.z - more && p.z < b.z + b.d + more)) && p.y > b.y - 0.3 && p.y < b.y + b.h - 0.5;
    const through = (ticks) => { const have = missing(ticks.at(-1)).length, k = ticks.findIndex((q) => missing(q).length === have); return { k, have, passed: (b) => ticks.findIndex((q, i) => i > k && within(b, q)), before: (b) => ticks.slice(0, k).some((q) => within(b, q)) }; };
    const seenBy = runs.map(through), door = info.boxes.filter((b) => b.h > info.height * 0.8 && (!b.moving || /door|gate|barrier|lock/i.test(b.key))).find((b) => seenBy.length && seenBy.every((s) => s.passed(b) > 0 && !s.before(b)));
    if (process.env.GREMLIN_DEBUG) console.error('KEY', info.level, 'items', [...keys].join(), 'wins', runs.length, 'door', door?.id);
    if (door) {
      const { k, have, passed } = seenBy[0], ticks0 = runs[0], entry = passed(door), after = [];
      let i = entry; // the last moment outside the door
      while (i > k && within(door, ticks0[i], info.radius + 0.15)) i--;
      const stood = ticks0[i], isOpen = (p) => within(door, p) || split(p.off).includes(String(door.id));
      for (const note of [...seen.wakes.values()].slice(0, remote ? 60 : 100)) {
        if (after.length >= 2) break;
        const path = fullPath(note), r = await d.run(0, path), q = r.ticks.at(-1);
        used += r.ticks.length;
        if (q && q.on && q.status === 'playing' && r.ticks.length === path.length && missing(q).length === have && !split(q.off).includes(String(door.id)) && !r.ticks.some((p) => within(door, p))) after.push({ path, t: q });
      }
      const goal = { x: stood.x, y: stood.y, z: stood.z };
      for (const { path, t: q } of after) {
        let there = 0;
        const arrived = (p) => { if (within(door, p, info.radius + 0.3) && !isOpen(p)) there++; return isOpen(p); };
        const go = { stopOnWin: true, arrived, aim: goal };
        const tries = await attempts({ ...go, ticks: goodBudget, seed: `${seed}/key`, after: path }, remote ? 3 : 4);
        if (process.env.GREMLIN_DEBUG) console.error('KEY', info.level, 'door', door.id, near2(door), 'stood', goal, 'there', there, 'opened', tries.map((r) => !!r.seen.won), 'used', tries.map((r) => r.used));
        if (tries.some((r) => r.seen.won || r.seen.crash) || there < 20) continue;
        // The same without dying has to work, or this says nothing.
        // Begin a few seconds before the door, unless something else that may matter happened on the way there.
        let begin = Math.max(k, entry - 4 * info.tps);
        while (begin > k && !ticks0[begin].on) begin--;
        if (ticks0[begin].left !== ticks0[k].left || ticks0[begin].node.split('|')[0] !== ticks0[k].node.split('|')[0]) begin = k;
        const stands = there, control = await attempts({ ...go, ticks: goodBudget, seed: `${seed}/key`, after: winner.slice(0, begin + 1) }, remote ? 3 : 4);
        if (process.env.GREMLIN_DEBUG) console.error('KEY control', control.map((r) => !!r.seen.won), control.map((r) => r.used));
        if (!control.some((r) => r.seen.won)) continue;
        lostKey = true;
        add('lost-key', 'high', `Dying with the key makes ${L} impossible to finish`, `After picking up the key and dying, the key is not in the level any more, but the door around ${near2(door)} stays shut. Gremlin stood right next to it ${stands} times. Without dying in between, the door opens.`, path, { door: door.id, tries: stands }, { x: q.x, y: q.y, z: q.z });
        break;
      }
    }
  }

  // ---- dying should not make the level impossible ----
  const fresh = world(info.start), cases = new Map(), notes = [...seen.wakes].filter(([w]) => w !== fresh).slice(0, remote ? 12 : 40);
  for (const [, note] of notes) {
    // Give everything time to come back first.
    const path = [...fullPath(note), ...Array(WAIT * info.tps).fill(0)], r = await d.run(0, path), t = r.ticks.at(-1);
    used += r.ticks.length;
    if (r.crash || !t || t.status !== 'playing' || r.ticks.length < path.length) continue;
    if (world(t) !== fresh && !cases.has(world(t))) cases.set(world(t), { path, t });
  }
  // If a winning run stood on the same platform with the world in the same state, it is clearly fine.
  const fine = new Set();
  if (cases.size) for (const w of seen.wins.slice(0, 5)) { const r = await d.run(0, fullPath(w)); used += r.ticks.length; for (const t of r.ticks) if (t.on) fine.add(`${world(t)} ${t.on}`); }
  const arrived = (p) => fine.has(`${world(p)} ${p.on}`);
  let odd = [...cases.values()].filter(({ t }) => !fine.has(`${world(t)} ${t.on}`)).slice(0, remote ? 4 : 10);
  if (remote && odd.length) {
    // One quick search each, side by side. Only the ones that fail get a thorough look.
    const quick = await Promise.all(odd.map(({ path }) => hunt({ ticks: goodBudget / 3, seed: `${seed}/quick`, after: path, stopOnWin: true, arrived })));
    odd = odd.filter((_, i) => !quick[i].seen.won && !quick[i].seen.crash);
  }
  for (const { path, t } of lostKey ? [] : odd) {
    const tries = await attempts({ ticks: goodBudget, seed: `${seed}/after`, after: path, stopOnWin: true, arrived }, remote ? 3 : 4);
    if (tries.some((r) => r.seen.won || r.seen.crash)) continue;
    const gone = split(info.start.left).filter((i) => !split(t.left).includes(i)).map((i) => info.things.find((q) => String(q.id) === i)).filter(Boolean);
    const away = split(t.off).filter((i) => !split(info.start.off).includes(i)).map((i) => info.boxes.find((b) => String(b.id) === i)).filter(Boolean);
    const why = gone.length && t.node.split('|')[0] === info.start.node.split('|')[0] ? ` The ${gone.map((g) => g.kind).join(' and ')} is gone, but it no longer counts.`
      : away.length ? ` The ${away[0].kind === 'ground' ? 'platform' : away[0].kind} around ${near(away[0])} was still missing ${WAIT} seconds later.` : '';
    add('softlock', 'high', `Dying can make ${L} impossible to finish`, `After dying and waking up at x ${t.x.toFixed(1)}, y ${t.y.toFixed(1)}, z ${t.z.toFixed(1)}, Gremlin could not reach the goal in ${tries.reduce((s, r) => s + r.used, 0).toLocaleString('en-US')} more moves. From a fresh start it can.${why}`, path, { missing: [...gone.map((g) => g.kind), ...away.map((b) => b.id)] }, { x: t.x, y: t.y, z: t.z });
    break; // one is enough, the rest usually has the same cause
  }

  // ---- can it be done without the key? ----
  const lock = ['key', 'switch'].find((u) => info.things.some((t) => t.use === u));
  if (lock && seen.won && !seen.noKeyWin) {
    const race = {}, all = (x.all ?? [x]).map((y) => [y, y.spots.filter((s) => s.left === info.start.left && s.snap !== undefined && s.node)]).filter(([, head]) => head.length);
    const tries = await Promise.all(all.map(([y, head], i) => search(y.d, { ticks: ticks * (remote ? 0.5 : 1), seed: `${seed}/keyless/${i}`, keyless: true, stopOnWin: true, race, head })));
    for (const r of tries) used += r.used;
    const win = tries.map((r) => r.seen.noKeyWin).find(Boolean);
    if (win) add('skip', 'medium', `You can finish ${L} without the ${win.skipped}`, `The level has a ${win.skipped}, but Gremlin reached the goal without ever ${win.skipped === 'key' ? 'picking it up' : 'using it'}.`, fullPath(win), {}, { x: win.x, y: win.y, z: win.z });
  }

  // ---- can it be done without getting hurt? ----
  if (seen.safest.hurts > 0 && !await eachHitAvoidable()) {
    // Carry on from every spot that was already reached unhurt.
    const race = {}, all = (x.all ?? [x]).map((y) => [y, y.spots.filter((s) => !s.hurts && s.snap !== undefined && s.node)]).filter(([, head]) => head.length);
    const tries = await Promise.all(all.map(([y, head], i) => search(y.d, { ticks: ticks * (remote ? 1 : 3), seed: `${seed}/careful/${i}`, careful: true, stopOnWin: true, race, head })));
    for (const r of tries) used += r.used;
    if (!tries.some((r) => r.seen.won || r.seen.crash)) {
      const path = fullPath(seen.safest), r = await d.run(0, path);
      const i = r.ticks.findIndex((t) => t.events.some((e) => e.type === 'damage'));
      if (i >= 0) {
        const t = r.ticks[i], by = t.events.find((e) => e.type === 'damage').by;
        add('unavoidable-hit', 'medium', `You cannot finish ${L} without getting hurt`, `Gremlin finished the level, but never without being hit. In its best run the ${by} hit at x ${t.x.toFixed(1)}, y ${t.y.toFixed(1)}, z ${t.z.toFixed(1)}. Another ${tries.reduce((s, q) => s + q.used, 0).toLocaleString('en-US')} careful moves found no way past.`, path.slice(0, i + 1), { by }, { x: t.x, y: t.y, z: t.z });
      }
    }
  }

  // Take the hits of the best run one at a time. If Gremlin can get past each of them unhurt, then the
  // whole level can be done unhurt.
  async function eachHitAvoidable() {
    const path = fullPath(seen.safest), r = await d.run(0, path), t = r.ticks, S = info.tps;
    used += t.length;
    const hits = t.flatMap((q, i) => (q.events.some((e) => e.type === 'damage') ? [i] : [])), groups = [];
    // After a hit the player often cannot be hurt for a moment, so the run only counts again a while later.
    for (const i of hits) if (groups.length && i - groups.at(-1).to < 3 * S) groups.at(-1).to = i; else groups.push({ from: i, to: i });
    const passed = await Promise.all(groups.map(async (g, k) => {
      const after = Math.min(g.to + 3 * S, t.length - 1), until = groups[k + 1]?.from ?? t.length;
      const places = new Map(); // where the run stood after this, in which state of the world
      for (let i = after; i < until; i++) if (t[i].on) { const w = `${world(t[i])} ${t[i].on}`; if (!places.has(w)) places.set(w, []); if (i % 3 === 0) places.get(w).push(t[i]); }
      const there = (p) => places.get(`${world(p)} ${p.on}`)?.some((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.6);
      let start = Math.max(0, g.from - S); // begin a moment before it, standing somewhere
      while (start > 0 && !(t[start].on && t[start].hp > 0)) start--;
      const goal = t.slice(after, until).find((q) => q.on) ?? info.goal;
      const go = { seed: `${seed}/hit/${k}`, after: path.slice(0, start), stopOnWin: true, careful: true, arrived: there, aim: goal };
      return { go, ok: (await attempts({ ...go, ticks: ticks * 0.15 }, 2)).some((q) => q.seen.won) };
    }));
    // "You cannot avoid this" is a strong claim, so look at those a lot longer.
    for (const { go, ok } of passed) if (!ok && !(await attempts({ ...go, seed: `${go.seed}/again`, ticks: ticks * 0.8 }, 4)).some((q) => q.seen.won)) return false;
    return true;
  }

  // ---- how long do platforms keep you waiting? ----
  const box = (node) => info.boxes.find((b) => String(b.id) === node.split('|')[1]);
  const hops = route.filter((e) => e.to !== 'goal' && box(e.to)?.moving && box(e.from) && !box(e.from).moving);
  const apart = (a, p) => Math.hypot(Math.max(0, a.x - p[1] - p[4], p[1] - a.x - a.w), Math.max(0, a.z - p[3] - p[6], p[3] - a.z - a.d));
  // The way to the goal leaves out side trips, such as fetching a key. Look at who rode what in the best runs.
  for (const w of new Set([seen.won, seen.safest, ...seen.wins.slice(0, 2)])) {
    const t = (await d.run(0, fullPath(w), { film: 'places' })).ticks;
    used += t.length;
    let last = null, ride = null;
    t.forEach((p, i) => {
      if (!p.on) return;
      const b = info.boxes.find((q) => q.id === p.on);
      if (b === last) { if (ride) ride.end = i; return; }
      if (ride) { const { e, start, end } = ride; e.ride = Math.min(e.ride ?? Infinity, (end - start) / info.tps); ride = null; }
      if (b?.moving && last && !last.moving) {
        let e = hops.find((q) => q.from.endsWith(`|${last.id}`) && q.to.endsWith(`|${b.id}`));
        if (!e) hops.push(e = { from: `|${last.id}`, to: `|${b.id}` });
        // How far away and how high up was it when the player got on?
        const m = p.film.boxes.find((q) => q[7] === b.id);
        if (m) { e.gap = Math.max(e.gap ?? 0, apart(last, m)); e.up = Math.max(e.up ?? -Infinity, m[2] + m[5] - last.y - last.h); }
        ride = { e, start: i, end: i };
      }
      last = b;
    });
  }
  if (hops.length) {
    const r = await d.run(0, Array(100 * info.tps).fill(0), { film: 'places' });
    used += r.ticks.length;
    const slow = new Map(); // platform -> the longest wait for it
    // How far up can the player jump here? At least as far as it did between two platforms that stay where they are.
    const still = (n) => { const b = n !== 'goal' && box(n); return b && !b.moving ? b.y + b.h : NaN; }, reach = Math.max(2, ...[...x.edges.values()].map((e) => still(e.to) - still(e.from)).filter((q) => q < 12));
    for (const e of hops) {
      const a = box(e.from), m = box(e.to);
      let away = 0, worst = 0, met = 0, end = 0;
      // On a big wheel, the next gondola will do as well.
      const alike = new Set(info.boxes.filter((q) => q.moving && Math.abs(q.w - m.w) < 0.1 && Math.abs(q.d - m.d) < 0.1 && Math.abs(q.h - m.h) < 0.1).map((q) => q.id));
      r.ticks.forEach((t, i) => {
        const here = t.film.boxes.some((p) => { if (!alike.has(p[7])) return false; const up = p[2] + p[5] - a.y - a.h; return apart(a, p) < Math.max(2.5, (e.gap ?? 0) + 0.3) && up > -2 && up < Math.max(reach, e.up ?? 0) + 0.1; });
        if (here) { if (met && away > worst) { worst = away; end = i; } met++; away = 0; } else away++;
      });
      if (process.env.GREMLIN_DEBUG) console.error('WAIT', info.level, near(m), 'met', met, 'worst', worst / info.tps, 'ride', e.ride, 'gap', e.gap, 'up', e.up);
      const long = worst / info.tps, all = long + (e.ride ?? 0);
      if (!met || long < SLOW && (all < WITH_RIDE || long < 4) || slow.get(m.id) >= worst) continue;
      if (slow.has(m.id)) found.splice(found.findIndex((f) => f.type === 'slow-platform' && f.evidence.platform === m.id), 1);
      slow.set(m.id, worst);
      add('slow-platform', 'medium', `A platform on ${L} keeps you waiting`, `If you just miss the moving platform around ${near(m)}, it takes ${Math.round(long)} seconds to come back.${e.ride > 4 ? ` The ride itself takes another ${Math.round(e.ride)} seconds, with nothing to do.` : ''}`, Array(end).fill(0), { seconds: Math.round(long), platform: m.id });
    }
  }
  return { found, used };
}
