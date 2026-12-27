// Rules that hold for nearly every platformer, whatever it looks like: finishing a level leads to the
// next one, spikes hurt, checkpoints work, equal coins are worth the same, platforms keep to their
// path, nobody can jump forever, lives run out, and a faster screen does not change the game.
import { fullPath, inside } from './explore.js';
import { FRESH, plain } from './actions.js';
import { apart, partWays, upTo } from './leftover.js';

const IDLE = 120; // seconds to watch platforms for

const r1 = (x) => x.toFixed(1), mid = (m) => `x ${r1(m.x + m.w / 2)}, y ${r1(m.y + m.h / 2)}, z ${r1(m.z + m.d / 2)}`;
const place = (p) => ({ x: p.x, y: p.y, z: p.z });
const many = (kind) => (kind.endsWith('s') ? kind : `${kind}s`).replaceAll('_', ' ');

export async function rules(x, open, { order, fast }) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const found = [], summary = {};
  let used = 0;
  const add = (type, severity, title, detail, note, evidence = {}) => found.push({ type, severity, level: info.level, title, detail, evidence, actions: note.path ?? fullPath(note), where: note.x === undefined ? null : place(note) });
  const wait = (seconds) => Array(Math.max(0, Math.round(seconds * tps))).fill(0);
  const evenly = (list, n) => list.filter((_, i) => i % Math.max(1, Math.ceil(list.length / n)) === 0);
  if (seen.crash) return { found, used, summary };

  const canBeHurt = seen.hits.size > 0 || seen.badRespawn.size > 0, marks = info.marks ?? [], traps = marks.filter((m) => m.use === 'hazard' && !m.moving);
  const gap = (m, p) => Math.hypot(Math.max(m.x - p.x, p.x - m.x - m.w, 0), Math.max(m.z - p.z, p.z - m.z - m.d, 0));
  const close = (m, p, by) => p.x + info.radius > m.x - by && p.x - info.radius < m.x + m.w + by && p.y + info.height > m.y - by && p.y < m.y + m.h + by && (info.flat || (p.z + info.radius > m.z - by && p.z - info.radius < m.z + m.d + by));
  // Walk and jump into a hazard on purpose, from a few places next to it. Only times when it is the only
  // hazard the player touches say something about this one.
  async function poke(m, from) {
    const out = { hurt: 0, safe: 0, note: null }, enough = tps * 0.12, second = Math.round(tps * 0.9);
    for (const s of from) {
      const cx = m.x + m.w / 2 - s.x, cz = m.z + m.d / 2 - s.z, far = Math.hypot(cx, cz) || 1;
      const ways = info.moves.filter((w) => !info.actions[w.i].includes('jump') && (w.x * cx + w.z * cz) / far > 0.8).slice(0, 2);
      for (const w of ways) for (const early of [0, 0.03, 0.08, 0.14, 0.22, 0.32].map((n) => Math.round(n * tps))) {
        if (early && w.jump < 0) continue;
        const path = early ? [...Array(early).fill(w.i), ...Array(Math.round(tps * 0.2)).fill(w.jump), ...Array(second).fill(w.i)] : Array(second).fill(w.i);
        path[0] += FRESH;
        const r = await d.run(s.snap, path);
        used += r.ticks.length;
        let alone = 0;
        for (let i = 0; i < r.ticks.length; i++) {
          const p = r.ticks[i], hit = p.events.some((e) => e.type === 'damage' || e.type === 'respawn');
          // After a hit the player is often thrown back, so look at where it stood just before.
          const at = hit && i ? r.ticks[i - 1] : p, others = traps.some((q) => q !== m && close(q, at, hit ? 0.5 : 0));
          if (hit) { if (!others && close(m, at, 0.5)) out.hurt++; break; }
          alone = !others && inside(m, p, info) ? alone + 1 : 0;
          if (alone >= enough) { out.safe++; out.note ??= { from: s, actions: path.slice(0, i + 1), x: p.x, y: p.y, z: p.z }; break; }
        }
        if (out.safe + out.hurt >= 6) return out;
      }
    }
    return out;
  }
  // Lasers and the like switch on and off, so try again at other moments before calling something harmless.
  async function anytime(m, { from, actions }) {
    let touched = 0;
    for (let k = 1; k <= 15; k++) {
      const path = [FRESH, ...wait(k * 0.43), ...actions], r = await d.run(from.snap, path);
      used += r.ticks.length;
      if (r.ticks.some((p) => p.events.some((e) => e.type === 'damage' || e.type === 'respawn'))) return false;
      touched += r.ticks.some((p) => inside(m, p, info));
    }
    return touched >= 8;
  }
  const beside = (m) => x.spots.filter((s) => s.snap !== undefined && s.node && s.on && !s.hurts && gap(m, s) < 5 && !traps.some((q) => close(q, s, 0)) && Math.abs(s.y - m.y) < 3).sort((p, q) => gap(m, p) - gap(m, q)).filter((_, i, all) => i % Math.max(1, Math.floor(all.length / 6)) === 0).slice(0, 6);

  // ---- hazards and checkpoints ----
  const real = [];
  if (canBeHurt) for (const m of traps.slice(0, 40)) {
    const t = seen.marks.get(m.id), r = await poke(m, beside(m)), kind = m.kind.replaceAll('_', ' ');
    if (r.hurt || (t?.hurt && t.hurt * 8 > t.safe)) real.push(m);
    if (r.safe >= (t?.safe >= 3 ? 2 : 3) && !r.hurt) { if (await anytime(m, r.note)) add('harmless', 'medium', `A hazard on ${L} does nothing`, `The ${kind} around ${mid(m)} never hurt the player, who walked into it ${r.safe} times.`, r.note, { times: r.safe }); }
    else if (t && !t.hurt && t.safe >= 4 && !r.hurt && await anytime(m, t.notes.safe)) add('harmless', 'medium', `A hazard on ${L} does nothing`, `The ${kind} around ${mid(m)} never hurt the player, who went through it ${t.safe} times.`, t.notes.safe, { times: t.safe });
  }
  for (const m of marks) {
    const t = seen.marks.get(m.id);
    if (t && m.use === 'checkpoint' && t.deaths >= 5 && !t.back) add('dead-checkpoint', 'high', `A checkpoint on ${L} does not work`, `Gremlin touched the checkpoint around ${mid(m)} and died after that ${t.deaths} times, but never woke up there.`, t.notes.deaths, { deaths: t.deaths, ...(![...seen.marks.values()].some((o) => o.back) && { kind: 'checkpoint' }) }); // if none of them works, that is one problem
  }
  // The same hazard should hurt again a few seconds after the first hit.
  if (real.length) {
    const again = { hurt: 0, safe: 0, note: null };
    for (const m of real.slice(0, 5)) {
      const t = seen.marks.get(m.id), first = t?.notes.hurt;
      if (!first) continue;
      const path = [...fullPath(first), ...wait(4)], r = await d.run(0, path, { save: new Set([path.length]) }), p = r.ticks.at(-1);
      used += r.ticks.length;
      if (r.ticks.length < path.length || !p.on || p.hp <= 0 || inside(m, p, info)) continue;
      if (Math.hypot(p.x - info.start.x, p.z - info.start.z) < 1 && Math.abs(p.y - info.start.y) < 1.5) { // back at the start, so do exactly the same again
        for (const late of [0, 0.4]) {
          const once = fullPath(first), all = [...path, ...wait(late), plain(once[0]) + FRESH, ...once.slice(1), ...Array(Math.round(0.3 * tps)).fill(plain(once.at(-1)))], t = (await d.run(0, all)).ticks, k = path.length;
          used += t.length;
          if (t.some((o, i) => i >= k && o.events.some((e) => e.type === 'damage' || e.type === 'respawn'))) again.hurt++;
          else if (t.filter((o, i) => i >= k && inside(m, o, info)).length >= 4) { const o = t.at(-1); again.safe++; again.note ??= { path: all, x: o.x, y: o.y, z: o.z }; }
        }
        continue;
      }
      if (gap(m, p) > 5 || Math.abs(p.y - m.y) > 3) continue;
      const q = await poke(m, [{ snap: r.saved.get(path.length), from: null, actions: path, parent: null, x: p.x, y: p.y, z: p.z }]);
      if (q.safe && !q.hurt && !await anytime(m, q.note)) q.safe = 0;
      again.hurt += q.hurt; again.safe += q.safe;
      again.note ??= q.note && { path: [...path, ...q.note.actions], x: q.note.x, y: q.note.y, z: q.note.z };
    }
    // The search itself saw a lot of touches too. Things that never hurt anybody are not counted.
    const past = traps.map((m) => seen.marks.get(m.id)).filter((t) => t && !(t.safe && !t.hurt && !t.shared)), sum = (k) => past.reduce((s, t) => s + t[k], 0);
    if (!again.hurt && sum('numb') >= 15 && sum('again') * 15 <= sum('numb')) { again.safe += sum('numb'); again.note ??= past.find((t) => t.notes.numb).notes.numb; }
    if (again.safe >= 2 && !again.hurt) add('immune', 'high', `After one hit, nothing hurts the player any more on ${L}`, `Hazards that had hurt the player before did nothing later on. Gremlin went into them ${again.safe} times, more than 3 seconds after a hit.`, again.note);
  }
  if (seen.over) add('too-much-health', 'medium', `Health can go over the maximum on ${L}`, `The player had ${seen.over.hp} health, but the most should be ${info.fullHealth}.`, seen.over, { health: seen.over.hp, most: info.fullHealth });

  // ---- items of the same kind should be worth the same ----
  const kinds = new Map();
  for (const [id, w] of seen.worth) { const q = info.things.find((o) => o.id === id); if (q) (kinds.get(q.kind) ?? kinds.set(q.kind, []).get(q.kind)).push({ ...[...w.values()].sort((a, b) => b.n - a.n)[0], all: w, q }); }
  for (const [kind, list] of kinds) {
    const count = new Map();
    for (const w of list) count.set(w.amount, (count.get(w.amount) ?? 0) + 1);
    const [usual, n] = [...count].sort((a, b) => b[1] - a[1])[0], odd = list.filter((w) => w.amount !== usual && w.n >= 2 && w.n >= 8 * (w.all.get(usual)?.n ?? 0)); // now and then two things pay at once
    if (list.length >= 3 && n >= list.length * 0.6 && odd.length) add('odd-item', 'medium', `A ${kind.replaceAll('_', ' ')} on ${L} is worth something else`, `The ${kind.replaceAll('_', ' ')} at x ${r1(odd[0].q.x)}, y ${r1(odd[0].q.y)}, z ${r1(odd[0].q.z)} changes the score by ${odd[0].amount}. The others give ${usual}.`, odd[0], { amount: odd[0].amount, usual });
  }

  // ---- the numbers on the screen should be right ----
  const wrong = await screen();
  if (wrong) add('stale-text', 'medium', `A number on the screen is wrong on ${L}`, `The ${wrong.what} was ${wrong.value}, but the screen still said "${wrong.text}" after more than a second.`, wrong, { text: wrong.text });

  // ---- running speed should not depend on the direction ----
  // Run both ways from the same spots. Walls, ladders, ice and conveyors make a difference in some
  // places, so it has to be the same nearly everywhere.
  const quiet = x.spots.filter((s) => s.snap !== undefined && s.node && s.on && !info.boxes.find((q) => q.id === s.on)?.moving);
  for (const [way, other, A, B] of [['e', 'w', 'right', 'left'], ['n', 's', 'forward', 'back']]) {
    const i = info.moves.find((m) => m.name === way)?.i, j = info.moves.find((m) => m.name === other)?.i, pairs = [];
    if (i === undefined || j === undefined) continue;
    const step = Math.max(1, Math.floor(quiet.length / 80)), still = Math.round(tps * 0.25);
    const speed = async (snap, m, seconds) => { // stop first, then run
      const length = still + Math.round(tps * seconds), path = [...Array(still).fill(0), ...Array(length - still).fill(m)]; path[0] += FRESH; path[still] += FRESH;
      const t = (await d.run(snap, path)).ticks, a = t.at(-4), b = t.at(-1);
      used += t.length;
      return { path, x: b?.x, y: b?.y, z: b?.z, v: t.length === length && t.every((q) => q.on && !q.events.length) ? Math.hypot(b.x - a.x, b.z - a.z) * tps / 3 : 0 };
    };
    for (let k = 0; k < quiet.length && pairs.length < 12; k += step) {
      if (pairs.filter((q) => q.from.on === quiet[k].on).length > 3) continue; // look at different places
      const rest = (await d.run(quiet[k].snap, [FRESH, ...wait(0.7)])).ticks, a = rest[Math.round(tps * 0.45)], b = rest.at(-1);
      used += rest.length;
      if (!a || Math.hypot(b.x - a.x, b.z - a.z) > 0.03) continue; // a conveyor belt or the wind pushes here
      for (const seconds of [0.7, 0.3]) { // small platforms only have room for a short run
        const p = await speed(quiet[k].snap, i, seconds), q = p.v > 0.3 ? await speed(quiet[k].snap, j, seconds) : p;
        if (p.v > 0.3 && q.v > 0.3) { pairs.push({ from: quiet[k], p, q, ratio: p.v / q.v }); break; }
      }
    }
    const slow = pairs.filter((r) => r.ratio < 1 / 1.15), quick = pairs.filter((r) => r.ratio > 1.15), odd = slow.length > quick.length ? slow : quick;
    if (pairs.length < 4 || odd.length < pairs.length * 0.8 || new Set(odd.map((q) => q.from.on)).size < Math.min(2, new Set(quiet.map((q) => q.on)).size)) continue;
    const r = odd[Math.floor(odd.length / 2)], [s, u] = odd === slow ? [r.p, r.q] : [r.q, r.p];
    add('uneven-speed', 'medium', `Running ${odd === slow ? A : B} is slower than running ${odd === slow ? B : A}`, `From the same spot, the player reaches ${r1(s.v)} m/s one way and ${r1(u.v)} m/s the other way.`, { from: r.from, actions: s.path, x: s.x, y: s.y, z: s.z }, { slow: s.v, quick: u.v });
  }

  // ---- does something keep pushing the player? ----
  // Without any button held, the player should come to rest. Wind and conveyors push in some places, but
  // always there. So compare players who stand in the same place after different things happened to them.
  const boxOf = new Map(info.boxes.map((b) => [b.id, b])), steady = x.spots.filter((s) => s.snap !== undefined && s.node && s.on > 0 && !boxOf.get(s.on)?.moving && !s.node.includes('?'));
  if (steady.length > 10) {
    // How fast does the player slide along, during the whole time? 0 if it stops, null if something else happens.
    const slide = async (s, seconds) => {
      const t = (await d.run(s.snap, [FRESH, ...wait(seconds)])).ticks, skip = Math.round(tps * 0.35), v = [];
      used += t.length;
      for (let i = skip; i < t.length; i++) { if (!t[i].on || t[i].on !== s.on || t[i].events.length) break; v.push([(t[i].x - t[i - 1].x) * tps, (t[i].z - t[i - 1].z) * tps]); }
      if (v.length < tps * 0.25) return null;
      const size = v.map(([a, b]) => Math.hypot(a, b)), least = Math.min(...size), mean = Math.hypot(v.reduce((q, [a]) => q + a, 0), v.reduce((q, [, b]) => q + b, 0)) / v.length;
      return { v: least < 0.3 ? 0 : mean, rests: v.length === t.length - skip && Math.max(...size) < 0.05, ticks: skip + v.length, seconds: v.length / tps };
    };
    const step = Math.max(1, Math.floor(steady.length / 400)), sliding = [];
    for (let k = steady.length - 1; k >= 0 && sliding.length < 12; k -= step) { const q = await slide(steady[k], 1); if (q?.v > 0.4) sliding.push(steady[k]); }
    let proof = null, places = 0;
    // Someone on the very edge of a conveyor belt may rest there.
    const rim = (o) => { const b = boxOf.get(o.on); return !b || o.x < b.x + 0.15 || o.x > b.x + b.w - 0.15 || (!info.flat && (o.z < b.z + 0.15 || o.z > b.z + b.d - 0.15)); };
    for (const s of sliding) {
      const q = await slide(s, 4);
      if (!q || q.v < 0.4) continue;
      const same = steady.filter((o) => o !== s && o.on === s.on && Math.hypot(o.x - s.x, o.z - s.z) < 1.5 && !rim(o)).slice(0, 12);
      let calm = 0;
      for (const o of same) if ((await slide(o, 4))?.rests) calm++;
      if (calm >= 2 || (calm && calm === same.length)) { places++; if (!proof || q.seconds > proof.q.seconds) proof = { s, q, calm }; }
    }
    const awake = [...seen.rests.values()].filter((c) => c.slide && c.still >= 2).sort((a, b) => b.slide - a.slide)[0];
    if (awake) add('keeps-moving', 'high', `Something keeps pushing the player on ${L}`, `After waking up near x ${r1(awake.note.x)}, y ${r1(awake.note.y)}, z ${r1(awake.note.z)}, the player slid along at ${r1(awake.speed)} m/s with no button held. Other times the player stands still there, so something that happened before dying is still having an effect.`, awake.note, { speed: awake.speed, times: awake.slide });
    else if (proof && proof.q.seconds > 0.6) {
      const end = [FRESH, ...wait(4)].slice(0, proof.q.ticks), t = (await d.run(proof.s.snap, end)).ticks.at(-1);
      add('keeps-moving', 'high', `Something keeps pushing the player on ${L}`, `With no button held, the player slid along at ${r1(proof.q.v)} m/s near x ${r1(proof.s.x)}, y ${r1(proof.s.y)}, z ${r1(proof.s.z)}. Other times the player stands still in the same place, so something that happened earlier is still having an effect.`, { from: proof.s, actions: end, x: t.x, y: t.y, z: t.z }, { speed: proof.q.v, places });
    }
  }

  // ---- springs should not get weaker when you land on them harder ----
  const told = new Set();
  for (const m of [...marks.filter((q) => q.use === 'spring' && !q.moving), ...info.boxes.filter((b) => b.kind === 'bounce' && !b.moving)].slice(0, 8)) {
    const soft = [], hard = [], near = x.spots.filter((s) => s.snap !== undefined && s.node && s.on && gap(m, s) < 7 && s.y < m.y + 6 && s.y > m.y - 3).sort((a, b) => gap(m, a) - gap(m, b));
    for (let k = 0; k < near.length && k < 60 && (soft.length < 4 || hard.length < 4); k += Math.max(1, Math.floor(Math.min(near.length, 60) / 15))) {
      const s = near[k], cx = m.x + m.w / 2 - s.x, cz = m.z + m.d / 2 - s.z, far = Math.hypot(cx, cz) || 1;
      const w = info.moves.filter((q) => !info.actions[q.i].includes('jump')).sort((a, b) => (b.x * cx + b.z * cz) - (a.x * cx + a.z * cz))[0];
      if (!w || (w.x * cx + w.z * cz) / far < 0.8) continue;
      for (const early of [0, 0.05, 0.15, 0.3]) {
        const run = early ? [...Array(Math.round(early * tps)).fill(w.i), ...Array(Math.round(tps * 0.15)).fill(w.jump)] : [], path = [...run, ...Array(Math.round(tps * 1.2)).fill(w.i)];
        if (early && w.jump < 0) continue;
        path[0] += FRESH;
        const first = (await d.run(s.snap, path)).ticks;
        used += first.length;
        // Where does it throw the player up? (Not from the jump button.)
        const vy = (i) => (first[i].y - first[i - 1].y) * tps, i = first.findIndex((t, j) => j > run.length + 1 && vy(j) > 3 && vy(j) - vy(j - 1) > 3 && gap(m, t) < 1 && Math.abs(t.y - m.y) < 2);
        if (i < 0) continue;
        const go = [...path.slice(0, i + 1), FRESH, ...wait(1.6)], t = (await d.run(s.snap, go)).ticks, base = t[i - 1].y; // let go of everything
        used += t.length;
        const fall = -Math.min(vy(i - 1), vy(Math.max(1, i - 2))), top = Math.max(...t.slice(i).map((q) => q.y)), end = t.findIndex((q, j) => j >= i && q.y === top);
        if (t.slice(i, end).some((q) => q.events.some((e) => e.type === 'damage' || e.type === 'respawn')) || (t[end + 1] && t[end + 1].on)) continue;
        (fall > 3 ? hard : fall < 1.5 ? soft : []).push({ launch: i + 1, base, high: top - base, from: s, actions: go.slice(0, end + 1), x: t[end].x, y: t[end].y, z: t[end].z });
      }
    }
    // Many people press jump at the very moment they touch a spring. That should not make it weaker.
    const hop = info.actions.indexOf('jump'), late = [];
    if (hop >= 0 && !told.has('spring-jump')) for (const s of soft.slice(0, 3)) {
      const start = s.actions.slice(0, s.launch), row = [];
      let first = null;
      for (let k = 0; k <= Math.round(tps * 0.16); k++) {
        const go = [...start, ...Array(k).fill(0), hop + (k ? 0 : FRESH), ...Array(Math.round(tps * 1.5)).fill(hop)], t = (await d.run(s.from.snap, go)).ticks, end = t.findIndex((q, j) => j > s.launch + k + 2 && q.y < t[j - 1].y - 1e-4), up = end < 0 ? t : t.slice(0, end), high = Math.max(...up.slice(s.launch).map((q) => q.y)) - s.base;
        used += t.length;
        if (up.some((q) => q.events.some((e) => e.type === 'damage' || e.type === 'respawn'))) continue;
        const bad = high < s.high * 0.75;
        row.push(bad);
        if (bad) first ??= { high, from: s.from, actions: go.slice(0, up.findIndex((q) => q.y - s.base === high) + 1), x: 0, y: 0, z: 0, k };
      }
      if (process.env.GREMLIN_DEBUG) console.error('SPRING', info.level, m.kind, r1(m.x), r1(m.y), 'high', s.high.toFixed(1), row.map((q) => (q ? 'x' : '.')).join(''));
      if (row.filter(Boolean).length >= 3) late.push({ first, s, n: row.filter(Boolean).length });
    }
    if (late.length >= 2 || (late.length && soft.length === 1)) {
      const { first, s, n } = late[0], t = (await d.run(first.from.snap, first.actions)).ticks.at(-1);
      told.add('spring-jump');
      add('spring-jump', 'medium', `Pressing jump on a ${m.kind.replaceAll('_', ' ')} on ${L} makes it weaker`, `Around x ${r1(m.x + m.w / 2)}, y ${r1(m.y)}, z ${r1(m.z + m.d / 2)} it throws the player ${r1(s.high)} m up. When the player presses jump up to ${(n / tps).toFixed(2)} seconds after touching it, that is only ${r1(first.high)} m. Many people press jump there without thinking, so it seems to fail at random.`, { ...first, x: t.x, y: t.y, z: t.z }, { normal: s.high, pressing: first.high, moments: n });
    }
    const mid = (list) => list.map((q) => q.high).sort((a, b) => a - b)[Math.floor(list.length / 2)];
    if (soft.length >= 2 && hard.length >= 2 && mid(hard) < mid(soft) * 0.8 && Math.max(...hard.map((q) => q.high)) < mid(soft) * 0.92) {
      const q = hard.find((o) => o.high === mid(hard));
      add('weak-spring', 'medium', `A ${m.kind.replaceAll('_', ' ')} on ${L} is weaker when you jump onto it`, `Walking onto it around x ${r1(m.x + m.w / 2)}, y ${r1(m.y)}, z ${r1(m.z + m.d / 2)} throws the player ${r1(mid(soft))} m up. Landing on it from a jump only gives ${r1(mid(hard))} m.`, q, { walking: mid(soft), jumping: mid(hard) });
      break;
    }
  }

  // ---- does pressing a switch again give more time? ----
  // Something appears when the player steps somewhere, and is gone again after a while.
  if (seen.won) {
    const path = fullPath(seen.won), r = await d.run(0, path), t = r.ticks, first = new Set((t[Math.min(10, t.length - 1)]?.off ?? '').split(',').filter(Boolean)), tried = new Set();
    used += t.length;
    for (let i = 11; i < t.length && tried.size < 3; i++) for (const id of first) {
      if (tried.has(id) || t[i].off.split(',').includes(id) || !t[i - 1].off.split(',').includes(id)) continue;
      tried.add(id);
      const box = info.boxes.find((b) => String(b.id) === id), missing = (p) => p.off.split(',').includes(id), plainly = info.moves.filter((m) => m.i && !info.actions[m.i].includes('jump') && (m.x || m.z) && !m.act);
      if (!box) continue;
      // Step on the switch from places around it, on foot, so that it is clear where it is.
      const around = x.spots.filter((s) => s.snap !== undefined && s.node && s.on && Math.abs(s.y - t[i].y) < 2.5 && Math.hypot(s.x - t[i].x, s.z - t[i].z) > 1 && Math.hypot(s.x - t[i].x, s.z - t[i].z) < 6).sort((p, q) => Math.hypot(p.x - t[i].x, p.z - t[i].z) - Math.hypot(q.x - t[i].x, q.z - t[i].z));
      let again = 0, longer = false, once = null, here = null, start = null;
      for (const s of evenly(around, 24)) {
        if (again >= 3 || longer) break;
        const to = [t[i].x - s.x, t[i].z - s.z], size = Math.hypot(...to), m = plainly.reduce((p, w) => ((w.x * to[0] + w.z * to[1]) / Math.hypot(w.x, w.z) > (p.x * to[0] + p.z * to[1]) / Math.hypot(p.x, p.z) ? w : p), plainly[0]);
        if (!m || (m.x * to[0] + m.z * to[1]) / Math.hypot(m.x, m.z) < size * 0.9) continue;
        const go = [FRESH + m.i, ...Array(Math.round(1.6 * tps)).fill(m.i)], w = (await d.run(s.snap, go)).ticks, j = w.findIndex((p) => !missing(p)), in2 = j + Math.round(0.12 * tps);
        used += w.length;
        if (j < 2 || !w[in2]?.on || w.slice(0, in2 + 1).some((p) => p.events.length)) continue;
        const r2 = await d.run(s.snap, go.slice(0, in2 + 1), { save: new Set([in2 + 1]) }), snap = r2.saved.get(in2 + 1);
        used += in2;
        if (snap === undefined) continue;
        // How long is it there, if the player does something else meanwhile?
        const lasts = async (acts, later = 16) => { const q = (await d.run(snap, [FRESH, ...acts, ...wait(later)])).ticks; used += q.length; return { n: q.findIndex(missing), q }; };
        const plain1 = await lasts([]), at0 = w[in2], n = plain1.n;
        if (n < tps * 1.5) continue;
        for (const dir of plainly) {
          const back = plainly.find((q) => q.x === -dir.x && q.z === -dir.z);
          if (!back || longer || again >= 3) continue;
          for (const far of [0.35, 0.6]) {
            const away = Array(Math.round(far * tps)).fill(dir.i), home = Array(away.length).fill(back.i), hold = Math.max(0, Math.round(n * 0.55) - away.length), acts = [...away, ...wait(hold / tps), ...home];
            const q = await lasts(acts), p = q.q[acts.length], out = q.q[away.length];
            if (!p || q.q.slice(0, acts.length + 1).some((o) => o.events.length || !o.on) || Math.hypot(p.x - at0.x, p.z - at0.z) > 0.5 || Math.hypot(out.x - at0.x, out.z - at0.z) < 1.5) continue;
            if (q.n < 0 || q.n > n + tps * 0.4) { longer = true; break; }
            // Does going away and back like that really press it? It should, once the time is up.
            const late = [...away, ...wait((n - away.length) / tps + 0.5), ...home], c = await lasts(late, 1);
            if (!c.q.slice(late.length - home.length).some((o) => !missing(o))) continue;
            again++; once ??= plain1; here ??= at0; start ??= { from: s, actions: go.slice(0, in2 + 1) };
          }
        }
      }
      if (process.env.GREMLIN_DEBUG) console.error('SWITCH', info.level, id, 'lasts', once?.n / tps, 'around', around.length, 'again', again, 'longer', longer);
      if (again >= 3 && !longer) add('no-extra-time', 'low', `Pressing a switch again on ${L} gives no extra time`, `Something around ${mid(box)} appears for ${r1(once.n / tps)} seconds when the player steps near x ${r1(here.x)}, y ${r1(here.y)}, z ${r1(here.z)}. Going back there before the time is up does not make it last longer.`, { ...start, x: here.x, y: here.y, z: here.z }, { seconds: once.n / tps, tries: again });
    }
  }

  // ---- do platforms and enemies keep to their path? ----
  if (info.boxes.some((b) => b.moving) || marks.some((m) => m.moving)) {
    const r = await d.run(0, wait(IDLE), { film: 'places' }), half = Math.floor(r.ticks.length / 2), range = new Map();
    used += r.ticks.length;
    if (r.ticks.length > 60 * tps) {
      r.ticks.forEach((t, i) => { for (const [kind, bx, by, bz, w, h, dd, id] of t.film.boxes) {
        let q = range.get(id);
        if (!q) range.set(id, q = { kind, lo: [bx, by, bz], hi: [bx, by, bz], first: [bx + w / 2, by + h / 2, bz + dd / 2], far: 0, at: 0 });
        [bx, by, bz].forEach((v, k) => {
          if (i < half) { q.lo[k] = Math.min(q.lo[k], v); q.hi[k] = Math.max(q.hi[k], v); } else { const over = Math.max(q.lo[k] - v, v - q.hi[k]); if (over > q.far) { q.far = over; q.at = i; } }
        });
      } });
      const worst = [...range.values()].sort((a, b) => b.far - a.far)[0];
      if (worst?.far > 0.6) add('drift', 'medium', `A ${worst.kind === 'mover' || worst.kind === 'ground' ? 'moving platform' : worst.kind.replaceAll('_', ' ')} on ${L} wanders off its path`, `The one that starts around x ${r1(worst.first[0])}, y ${r1(worst.first[1])}, z ${r1(worst.first[2])} ends up ${r1(worst.far)} m outside its usual path after ${Math.round(worst.at / tps)} seconds of waiting.`, { path: wait((worst.at + 1) / tps) }, { distance: worst.far });
    }
  }

  // ---- can the player keep jumping without landing? ----
  const jumps = info.moves.filter((m) => m.jump >= 0 && info.actions[m.i] !== 'wait'), still = info.actions.indexOf('jump');
  if (still > 0 && jumps.length) {
    const from = x.spots.filter((s) => s.snap !== undefined && s.node), step = Math.max(1, Math.floor(from.length / 24)), tap = Math.round(tps * 0.1), gap = Math.round(tps * 0.25);
    let hits = 0, best = null;
    for (let i = 0; i < from.length && hits < 3; i += step) {
      const m = jumps[(i / step) % jumps.length], go = m.i, hop = m.jump, path = [];
      for (let k = 0; k < 14; k++) path.push(...Array(tap).fill(hop), ...Array(gap).fill(go));
      path[0] += FRESH;
      const r = await d.run(from[i].snap, path), t = r.ticks;
      used += t.length;
      let row = 0, x0 = null;
      for (let k = 0; k < t.length; k++) {
        if (t[k].on || t[k].events.length) { row = 0; continue; }
        if (k % (tap + gap)) continue;
        // Did pressing jump throw the player up again, in the air?
        const rise = (j) => (t[j] && t[j - 1] ? t[j].y - t[j - 1].y : 0), up = [0, 1, 2].some((j) => k > 1 && t[k + j] && !t[k + j].on && rise(k + j) > 0.03 && rise(k + j) - rise(k + j - 1) > 0.03);
        if (!up) { row = 0; continue; }
        if (!row++) x0 = t[k];
        // Jumping up a wall or a ladder is fine, so it only counts when the player gets further away.
        if (row >= 5 && Math.hypot(t[k].x - x0.x, t[k].z - x0.z) > 3) { hits++; best ??= { from: from[i], actions: path.slice(0, k + 3), ...place(t[Math.min(k + 2, t.length - 1)]), row }; break; }
      }
    }
    if (hits >= 2) add('endless-jump', 'high', `The player can keep jumping in the air on ${L}`, `Gremlin jumped ${best.row} times in a row without landing, near x ${r1(best.x)}, y ${r1(best.y)}, z ${r1(best.z)}. That makes it possible to fly over the level.`, best, { jumps: best.row });
  }

  // ---- what happens after the level is won? ----
  let win = null, r = null, path, tried = 0; // a winning run that really wins when it is played from the start
  const stays = () => !r.crash && r.diary.at(-1) && r.diary.at(-1)[1] === r.diary[0][1] && !r.diary.at(-1)[2];
  for (const w of d.diary && seen.won ? [seen.won, ...seen.wins.filter((q) => q !== seen.won).slice(0, 5)] : []) {
    const all = fullPath(w), again = await d.run(0, all);
    used += again.ticks.length;
    if (again.ticks.at(-1)?.status !== 'won') continue;
    // Keep going for a moment, so that the player does not just brush against the goal.
    // If nothing happens after that, try other ways into the goal before saying so.
    const run = all.slice(0, again.ticks.length), before = win && { win, path, r };
    win = [...run, ...Array(Math.round((tried ? 0.5 : 0.2) * tps)).fill(plain(run.at(-1)))]; path = [...win, ...wait(10)];
    r = await d.diary(path, { stop: true });
    used += r.ticks ?? 0;
    if (!stays()) break;
    if (before) ({ win, path, r } = before);
    if (++tried >= 3) break;
  }
  if (win) {
    const own = r.diary[0]?.[1], last = r.diary.at(-1);
    if (r.crash) add('crash', 'high', `The game crashes after ${L}`, `The game stopped after the player reached the goal: ${r.crash.message}`, { path });
    for (const [message, at] of r.errors) if (!seen.errors.has(`${message} ${at}`)) { seen.errors.set(`${message} ${at}`, {}); add('script-error', 'high', `The game reports an error after ${L}`, `${message} Source: ${at}. It happened after the player reached the goal.`, { path }); }
    if (last) summary.next = last[1] === own || !last[1] ? (last[2] ? 'again' : '') : last[1];
    summary.path = path.slice(0, r.ticks ?? path.length); summary.win = win;
    // Many games wait a moment after the goal. What if the player touches it again meanwhile?
    const go = plain(win.findLast((a) => plain(a)) ?? 0), dir = info.moves.find((m) => m.i === go || m.jump === go), back = dir && info.moves.find((m) => m.x === -dir.x && m.z === -dir.z && !info.actions[m.i].includes('jump'));
    if (dir && back && last?.[1] && last[1] !== own && !r.crash) {
      const s = (a, seconds) => Array(Math.round(seconds * tps)).fill(a), there = dir.i, away = back.i;
      const ways = [[s(away, 0.25), s(there, 0.4)], [s(away, 0.45), s(there, 0.7)], [s(there, 0.35), s(away, 0.7), s(there, 0.5)], [s(there, 0.15), s(away, 0.35), s(there, 0.35), s(away, 0.35)]];
      for (const way of ways) {
        const again = [...win, ...way.flat(), ...wait(10)], q = await d.diary(again, { stop: true }), to = q.diary.at(-1)?.[1];
        used += q.ticks ?? 0;
        for (const [message, at] of q.errors) if (!seen.errors.has(`${message} ${at}`)) { seen.errors.set(`${message} ${at}`, {}); add('script-error', 'high', `The game reports an error after ${L}`, `${message} Source: ${at}. It happened when the player touched the goal twice.`, { path: again.slice(0, q.ticks) }); }
        if (!to || to === last[1] || q.crash) continue;
        const name = (scene) => { const i = order?.indexOf(scene) ?? -1; return i >= 0 ? `level ${i + 1}` : scene.split('/').pop().replace(/\.\w+$/, ''); };
        add('goal-twice', 'high', `Touching the goal twice changes what comes after ${L}`, `Normally ${name(last[1])} comes next. When the player stepped back and touched the goal again before that, the game loaded ${name(to)} instead.`, { path: again.slice(0, q.ticks) }, { normal: last[1], twice: to });
        break;
      }
    }
    if (order && summary.next) {
      const i = order.indexOf(own), to = order.indexOf(summary.next);
      if (i >= 0 && to >= 0 && to !== i + 1 && !(i === order.length - 1 && to === 0)) add('wrong-level', 'high', `Finishing ${L} leads to the wrong level`, `After the goal, the game loaded level ${to + 1}${i + 1 < order.length ? `, not level ${i + 2}` : ''}.`, { path: summary.path }, { to: summary.next });
    }
  }

  // For later: the shortest way to die without touching a checkpoint, and where the player wakes up.
  if (seen.fall) {
    const path = fullPath(seen.fall), r = await d.run(0, [...path, ...wait(1.5)]), i = r.ticks.findIndex((t) => t.events.some((e) => e.type === 'respawn')), t = r.ticks[Math.min(i + 3, r.ticks.length - 1)];
    used += r.ticks.length;
    if (i >= 0 && t.status === 'playing') summary.fall = { path: path.slice(0, i + 1), x: t.x, y: t.y, z: t.z };
  }

  // Starting over should forget the checkpoints as well.
  const flagged = d.diary && summary.fall && marks.filter((m) => m.use === 'checkpoint' && !m.moving).map((m) => ({ m, t: seen.marks.get(m.id) })).find(({ m, t }) => t?.back && Math.hypot(m.x - summary.fall.x, m.y - summary.fall.y, m.z - summary.fall.z) > 8);
  if (flagged) {
    // From the checkpoint, find a way to die again, and repeat it until the game starts the level over.
    const path = [...fullPath(flagged.t.notes.back), ...wait(1.5)], r = await d.run(0, path, { save: new Set([path.length]) }), snap = r.saved.get(path.length);
    used += r.ticks.length;
    let kill = null;
    for (const m of snap === undefined ? [] : info.moves) for (const act of [m.i, m.jump]) {
      if (kill || act < 0 || info.actions[m.i].includes('jump')) continue;
      const q = await d.run(snap, [act + FRESH, ...Array(Math.round(4 * tps)).fill(act)]), i = q.ticks.findIndex((p) => p.events.some((e) => e.type === 'respawn'));
      used += q.ticks.length;
      if (i >= 0) kill = [act + FRESH, ...Array(i).fill(act), ...wait(1.5)];
    }
    if (kill) {
      const all = [...path, ...Array.from({ length: 8 }, () => kill).flat(), ...wait(5)], q = await d.diary(all), own = q.diary[0]?.[1], load = q.diary.find((n) => n[2] > 0);
      used += q.ticks ?? 0;
      if (load && load[1] === own && load[0] > path.length) {
        const again = all.slice(0, load[0] + 2), woke = await wakesAt(d, again, summary.fall);
        if (woke) add('old-checkpoint-restart', 'high', `Checkpoints on ${L} still count after starting over`, `After touching the checkpoint around ${mid(flagged.m)} and losing the game, the level starts again. But dying at its start then puts the player at x ${r1(woke[1])}, y ${r1(woke[2])}, z ${r1(woke[3])}.`, { path: again }, { woke: woke.slice(1) });
      }
    }
  }

  // ---- do lives run out? ----
  if (d.diary && seen.fall && info.sees?.some((s) => s.startsWith('lives: '))) {
    const once = [...fullPath(seen.fall), ...wait(1.5)], first = await d.diary(once), start = first.diary[0]?.[4];
    used += first.ticks ?? 0;
    if (Number.isFinite(start) && start < 30) {
      const path = Array.from({ length: Math.ceil((start + 3) * 1.5) }, () => once).flat(), r = await d.diary(path), own = r.diary[0][1], lives = r.diary.filter((n) => n[1] === own && Number.isFinite(n[4]));
      used += r.ticks ?? 0;
      const low = lives.find((n) => n[4] < 0), over = low && r.diary.find((n) => n[0] > low[0] && (n[1] !== own || n[2] !== low[2]));
      if (first.diary.every((n) => n[4] === start) && lives.every((n) => n[4] === start) && r.diary.at(-1)[2] === 0) add('free-death', 'medium', `Dying does not cost a life on ${L}`, `The player died several times and still has ${start} lives.`, { path: once });
      else if (low && (over ? over[0] - low[0] : r.ticks - low[0]) > 3 * tps) add('no-game-over', 'high', `Running out of lives does not end the game on ${L}`, `The player had ${lives.at(-1)[4]} lives and could keep playing.`, { path: path.slice(0, low[0] + 3 * tps) }, { lives: lives.at(-1)[4] });
      for (const [message, at] of r.errors) if (!seen.errors.has(`${message} ${at}`)) { seen.errors.set(`${message} ${at}`, {}); add('script-error', 'high', `The game reports an error when the player runs out of lives on ${L}`, `${message} Source: ${at}.`, { path: path.slice(0, r.ticks) }); }
    }
  }

  // ---- does the game play the same on a faster screen? ----
  if (fast) {
    const other = await open({ fps: tps * fast });
    try {
      const run = async (path) => { const [a, b] = await Promise.all([d.run(0, path, { film: true }), other.run(0, path, { film: true })]); used += a.ticks.length + b.ticks.length; const n = Math.min(a.ticks.length, b.ticks.length); return n < path.length * 0.8 || [a, b].some((r) => r.ticks.some((t) => t.events.length)) ? null : [a.ticks.slice(0, n), b.ticks.slice(0, n)]; };
      const differ = (a, b, least) => Math.max(a, b) > least && (Math.min(a, b) < 1e-6 || Math.max(a, b) / Math.min(a, b) > 1.2), tests = [];
      const settle = wait(0.5), far = (t) => Math.hypot(t.at(-1).x - t[settle.length].x, t.at(-1).z - t[settle.length].z), high = (t) => Math.max(...t.map((q) => q.y)) - t[settle.length].y;
      for (const m of info.moves) if (info.actions[m.i] !== 'wait' && !info.actions[m.i].includes('jump') && info.actions[m.i].length === 1) tests.push(['running', [...settle, ...Array(Math.round(tps * 0.5)).fill(m.i)], far, 0.5]);
      if (still > 0) tests.push(['jumping', [...settle, ...Array(Math.round(tps * 0.5)).fill(still)], high, 0.3]);
      for (const [what, path, measure, least] of tests) {
        const r = await run(path);
        if (!r) continue;
        const [a, b] = r.map(measure);
        if (differ(a, b, least)) { add('frame-rate', 'high', `The game plays differently on faster screens`, `On a screen with ${tps * fast} frames per second, ${what} for the same time gets ${(b / Math.max(a, 1e-6)).toFixed(1)} times as far as with ${tps}.`, { path }, { what, slow: a, fast: b }); break; }
      }
      if (!found.some((f) => f.type === 'frame-rate') && marks.concat(info.boxes).some((b) => b.moving)) {
        const path = wait(8), r = await run(path);
        if (r) {
          const [a, b] = r.map((ticks) => { const way = new Map(), last = new Map(); for (const t of ticks) for (const [kind, bx, by, bz, , , , id] of t.film.boxes) { const l = last.get(id); if (l) way.set(id, { kind, x: bx, y: by, far: (way.get(id)?.far ?? 0) + Math.hypot(bx - l[0], by - l[1], bz - l[2]) }); last.set(id, [bx, by, bz]); } return way; });
          for (const [id, p] of a) { const q = b.get(id); if (q && differ(p.far, q.far, 1.5)) { add('frame-rate', 'high', `The game plays differently on faster screens`, `On a screen with ${tps * fast} frames per second, the ${p.kind === 'mover' || p.kind === 'ground' ? 'moving platform' : p.kind.replaceAll('_', ' ')} around x ${r1(p.x)}, y ${r1(p.y)} moves ${(q.far / Math.max(p.far, 1e-6)).toFixed(1)} times as fast as with ${tps}.`, { path }, { slow: p.far, fast: q.far }); break; } }
        }
      }
      // Things that only start to move when the player gets on them, such as a platform that falls.
      if (d.probe && !found.some((f) => f.type === 'frame-rate')) {
        const u = info.unit, up = info.down ? -1 : 1, stem = (key) => key.replace(/[\s\d_()-]+(?=\/|$)/g, ''), kinds = new Map();
        for (const b of info.boxes) if (!b.moving && b.w < 30 && !kinds.has(stem(b.key))) kinds.set(stem(b.key), b);
        for (const b of [...kinds.values()].slice(0, 40)) {
          const top = [(b.x + b.w / 2) * u, up * (b.y + b.h + 0.05) * u, (b.z + b.d / 2) * u], job = { acts: [[0, Math.round(2.2 * tps)]], pokes: [[Math.round(0.3 * tps), { place: top }]], watch: [`@at ${b.key}`] };
          const way = async (q) => { const r = await q.probe(job).catch(() => null), all = r?.watched?.map(([p]) => p) ?? [], end = all.findIndex((p) => !Array.isArray(p)), l = end < 0 ? all : all.slice(0, end); used += r?.ticks ?? 0; return l.length > tps * 0.5 ? l.map((p) => Math.hypot(...p.map((v, i) => v - l[0][i])) / u) : null; };
          const a = await way(d);
          if (!a || Math.max(...a) < 0.5) continue;
          const c = await way(other), i = c && Math.min(a.findIndex((v) => v > Math.max(...a) * 0.6), c.length - 1);
          if (c && differ(a[i], c[i], 0.3)) {
            const [x0, y0, z0] = [b.x + b.w / 2, b.y + b.h, b.z + b.d / 2];
            add('frame-rate', 'high', 'The game plays differently on faster screens', `On a screen with ${tps * fast} frames per second, the ${['ground', 'mover', 'crumble'].includes(b.kind) ? 'platform' : b.kind.replaceAll('_', ' ')} around x ${r1(x0)}, y ${r1(y0)}, z ${r1(z0)} gets ${(c[i] / Math.max(a[i], 1e-6)).toFixed(1)} times as far in the same time once the player stands on it.`, { path: wait(1) }, { slow: a[i], fast: c[i] });
            break;
          }
        }
      }
    } finally { other.close(); }
  }
  return { found, used, summary };

  // Finds a text that follows the score or the health most of the time, and a moment when it did not.
  async function screen() {
    const labels = new Map(), hold = tps, lives = info.sees?.some((s) => /^health: .*lives/i.test(s));
    // A text can also say what it is about, such as "Lives 3".
    const says = { score: /(?:score|points)\D{0,3}(\d+)/i, health: lives ? /(?:lives|health|hp|hearts)\D{0,3}(\d+)/i : /(?:health|hp|hearts)\D{0,3}(\d+)/i };
    // Without a goal: the way to where the most was collected.
    const rich = seen.won ? null : x.spots.filter((s) => s.parent && Number.isFinite(s.score)).sort((a, b) => b.score - a.score)[0];
    for (const note of [seen.won, rich && { from: rich.parent, actions: rich.actions, x: rich.x, y: rich.y, z: rich.z }, seen.busy, ...seen.wins.slice(1, 3), ...[...seen.wakes.values()].slice(0, 2), seen.over].filter(Boolean)) {
      const path = [...fullPath(note), ...wait(2.5)], t = (await d.run(0, path, { film: true })).ticks;
      used += t.length;
      if (!t.some((p) => p.film.texts?.length)) return null;
      for (const [what, value] of [['score', (p) => p.score], ['health', (p) => p.hp]]) {
        const since = new Map(); // label -> [text, value, tick]
        for (let i = 0; i < t.length; i++) for (const [name, text] of t[i].film.texts) {
          const v = value(t[i]), old = since.get(name), key = `${what} ${name}`;
          if (!old || old[0] !== text || old[1] !== v) since.set(name, [text, v, i]);
          if (!Number.isInteger(v) || i - since.get(name)[2] !== hold) continue;
          const shown = (text.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+/g) ?? []).map(Number).includes(v), q = labels.get(key) ?? labels.set(key, { what, right: new Map(), wrong: [], named: 0 }).get(key), named = says[what].exec(text);
          if (named) q.named += Number(named[1]) === v ? 1 : 0;
          if (shown && !(named && Number(named[1]) !== v)) q.right.set(v, text); else q.wrong.push({ what, value: v, text: text.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60), path: path.slice(0, i + 1), x: t[i].x, y: t[i].y, z: t[i].z, named: !!named });
        }
      }
    }
    // It has to show several values correctly, and change with them, or it is about something else.
    for (const q of labels.values()) if (q.wrong.length && q.right.size >= 2 && new Set(q.right.values()).size === q.right.size && q.right.size >= new Set(q.wrong.map((o) => o.value)).size * 1.5) return q.wrong[0];
    for (const q of labels.values()) { const bad = q.wrong.find((o) => o.named); if (bad && q.named >= 3) return bad; }
    // A counter that shows the number from the beginning and never moves, while no other text follows that number.
    for (const [key, q] of labels) {
      const [first] = q.right, others = [...labels].some(([k, o]) => k !== key && o.what === q.what && o.right.size >= 2);
      if (!first || q.right.size !== 1 || others || !/^(?:[^A-Za-z]{0,4}|\W*(?:score|points?|coins?|gems?|stars?|collected)\W*)\d+$/i.test(first[1].trim())) continue; // ("Keys 0" is about something else)
      if (new Set(q.wrong.map((o) => o.value)).size >= 2 && q.wrong.every((o) => o.text === first[1].trim())) return q.wrong.at(-1);
    }
    // Lives change when the player dies, so look at the screen before and after that.
    if (d.diary && info.sees?.some((s) => s.startsWith('lives: '))) for (const note of [seen.fall, ...seen.endings.values()].filter(Boolean).slice(0, 2)) {
      const path = [...fullPath(note), ...wait(2)], t = (await d.run(0, path, { film: true })).ticks, r = await d.diary(path), a = r.diary[0], b = r.diary.at(-1);
      used += 2 * t.length;
      if (r.crash || t.length < path.length || !b || b[2] !== a[2] || !(b[4] < a[4]) || b[0] > path.length - tps) continue;
      const lives = (p) => new Map((p.film.texts ?? []).map(([name, text]) => [name, /lives?\D{0,3}(\d+)/i.exec(text)]).filter(([, q]) => q)), then = lives(t[Math.min(a[0] + 30, t.length - 1)]), p = t.at(-1);
      for (const [name, q] of lives(p)) if (then.has(name) && Number(then.get(name)[1]) === a[4] && Number(q[1]) === a[4]) return { what: 'number of lives', value: b[4], text: q.input.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60), path, x: p.x, y: p.y, z: p.z };
    }
    return null;
  }
}

// Play `path`, at the end of which a level was just loaded, and die there right away.
// Where does the player wake up? Null if that is where it should be.
async function wakesAt(d, path, fall) {
  const q = await d.diary([...path, ...fall.path, ...Array(Math.round(1.5 * d.info.tps)).fill(0)], { follow: true }), t = q.steps?.filter(([i]) => i > path.length) ?? [];
  // Look for the moment the game moved the player.
  const jump = t.findIndex((p, i) => i && Math.hypot(p[1] - t[i - 1][1], p[2] - t[i - 1][2], p[3] - t[i - 1][3]) > 1.5), woke = jump > 0 && t[Math.min(jump + 3, t.length - 1)];
  return woke && Math.hypot(woke[1] - fall.x, woke[2] - fall.y, woke[3] - fall.z) > 4 ? woke : null;
}

// Some things only stand out next to the other levels.
export async function between(results, order, open) {
  if (!order) return;
  // A checkpoint should not be remembered in the next level. Play a level to the end, then die at the start of the next.
  await Promise.all(results.map(async (r) => {
    const next = results.find((q) => q.scene === r.summary.next && q !== r), fall = next?.summary.fall;
    if (!r.summary.win || !fall || !open) return;
    const d = await open(r.summary.level);
    try {
      const wait = (s) => Array(Math.round(s * d.info.tps)).fill(0), first = await d.diary([...r.summary.win, ...wait(10)], { stop: true }), arrive = first.diary.at(-1);
      if (first.crash || arrive?.[1] !== r.summary.next) return;
      const path = [...r.summary.win, ...wait(12)].slice(0, arrive[0] + 2), woke = await wakesAt(d, path, fall), name = (s) => (s.name ? `Level ${s.level} (${s.name})` : `Level ${s.level}`);
      if (!woke) {
        // Is anything else still having an effect in the next level?
        const own = next.summary.win && await open(next.summary.level);
        try {
          const w = own && await partWays(d, upTo(path, arrive[0]), own, next.summary.win.slice(0, 15 * d.info.tps));
          if (w) { r.findings.push({ type: 'leftover', severity: 'high', level: r.summary.level, title: `${name(next.summary)} plays differently after finishing ${name(r.summary)}`, detail: `${apart(w)}. So something from ${name(r.summary)} still has an effect.`, evidence: {}, actions: w.path, where: null }); r.clips.push(r.finish); }
        } finally { own?.close(); }
        return;
      }
      const [x, y, z] = woke.slice(1).map((v) => v.toFixed(1));
      r.findings.push({ type: 'old-checkpoint', severity: 'high', level: r.summary.level, title: `A checkpoint of ${name(r.summary)} still counts in ${name(next.summary)}`, detail: `After finishing ${name(r.summary)}, dying at the start of ${name(next.summary)} puts the player at x ${x}, y ${y}, z ${z}. When that level is started by itself, the player wakes up at x ${fall.x.toFixed(1)}, y ${fall.y.toFixed(1)}, z ${fall.z.toFixed(1)}.`, evidence: { woke: woke.slice(1), start: [fall.x, fall.y, fall.z] }, actions: path, where: null });
      r.clips.push(r.finish);
    } finally { d.close(); }
  }));
  const won = results.filter((r) => r.summary.next !== undefined), index = (r) => order.indexOf(r.scene), onward = won.filter((r) => order.indexOf(r.summary.next) === index(r) + 1);
  const moves = onward.length >= 2 && onward.length >= won.length / 2; // or does this game not move on by itself?
  for (const r of won) {
    const next = r.summary.next, L = r.summary.name ? `Level ${r.summary.level} (${r.summary.name})` : `Level ${r.summary.level}`, last = index(r) === order.length - 1;
    if (!moves && (next !== 'again' || last)) continue;
    if (last && next === '') continue; // the end of the game often is just a message
    const bad = next === '' ? ['dead-goal', `Reaching the goal of ${L} does nothing`, `The player touched the goal, but the next level did not start within 10 seconds. It does on other levels.`]
      : next === 'again' ? ['wrong-level', `Finishing ${L} starts it again`, 'After the goal, the same level was loaded once more.']
        : !last && !order.includes(next) ? ['wrong-level', `Finishing ${L} does not lead to the next level`, `After the goal, the game loaded ${next}.`] : null;
    if (bad) { r.findings.push({ type: bad[0], severity: 'high', level: r.summary.level, title: bad[1], detail: bad[2], evidence: {}, actions: r.summary.path, where: null }); r.clips.push(r.finish); }
  }
}
