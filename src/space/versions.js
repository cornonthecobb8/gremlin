// "gremlin compare <old game> <new game>": plays both versions with the same buttons and says what is different.
// For developers and AI agents who changed something and want to know what else it changed. See docs/REVIEW.md.
import fs from 'node:fs';
import path from 'node:path';
import { buttonsFor } from '../engines/index.js';
import { FRESH, plain } from './actions.js';
import { explore, search } from './explore.js';
import { localDriver } from './local.js';
import { ownPlaces } from './cli.js';
import { match, twin } from './twin.js';

const r1 = (n) => n.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`;
const times = (n) => (n === 1 ? 'once' : `${n.toLocaleString('en-US')} times`);
const pct = (n, of) => (n === of ? '100%' : `${Math.min(99.9, (n / of) * 100).toFixed(1)}%`);

// "World/brick2/CollisionShape3D" -> "brick2"
export function nameOf(q) {
  const parts = String(q.key ?? q.path ?? '').split('/').filter((p) => p && !/[#@]|^(CollisionShape|CollisionPolygon|StaticBody|AnimatableBody|RigidBody|Area)[23]D\d*$/.test(p));
  // In a web game: "level.platforms platforms 1" -> "platforms 1".
  return parts.at(-1)?.replace(/^\S+\.\S+ (?=\S+ \d+$)/, '') ?? q.kind.replaceAll('_', ' ');
}
const label = (q) => `${nameOf(q)} (${at({ x: q.x + (q.w ?? 0) / 2, y: q.y + (q.h ?? 0), z: q.z + (q.d ?? 0) / 2 })})`;

// Inputs as an experiment for `gremlin try` would write them.
export function buttonsOf(actions, info, keys) {
  const real = keys && buttonsFor(keys), out = [], held = (a) => (a ? real?.[info.actions[a]] ?? info.actions[a].split('+') : []), shares = (a, b) => held(a).some((k) => held(b).includes(k));
  for (const a of actions) { const last = out.at(-1); if (last && a < FRESH && last.a === plain(a)) last.n++; else out.push({ a: plain(a), n: 1, fresh: a >= FRESH && !!last && shares(last.a, plain(a)) }); }
  return out.map(({ a, n, fresh }) => { const name = info.actions[a]; return `${(real ? real[name]?.join('+') : name) || 'wait'}${fresh ? '!' : ''} ${n}t`; }).join(', ');
}

// Collects what is different while the explorer plays. `turned`: the new version is the one that is explored.
function makeBook(turned, half) { // half: ticks in half a second
  const groups = new Map(), errors = new Map(), pairs = new Map(), count = { moves: 0, runs: 0, same: 0, exact: 0, sameExact: 0 };
  const add = (key, more, run) => {
    let g = groups.get(key);
    if (!g) groups.set(key, g = { ...more, n: 0, gap: 0, samples: [], instead: new Map() });
    g.n++;
    if (run.other) g.instead.set(run.other, (g.instead.get(run.other) ?? 0) + 1);
    const { start, played } = run.path(), size = start.length + run.first + run.length;
    // leave: when the player last stood on something before the versions parted.
    if (g.samples.length < 6 || size < g.samples.at(-1).size) { g.samples.push({ size, path: [...start, ...played.slice(0, run.first + run.length + 1)], leave: run.leave === null ? null : start.length + run.leave }); g.samples.sort((p, q) => p.size - q.size); g.samples.length = Math.min(6, g.samples.length); }
    return g;
  };
  // How often each version reported this error. Only one that the other version never has says something about the change.
  const wrong = (message, inNew, path, crash) => { const e = errors.get(message) ?? errors.set(message, { message, crash, path: path(), old: 0, new: 0 }).get(message); e[inNew ? 'new' : 'old']++; };
  return {
    groups, errors, pairs, count,
    crash(crash, inOther, path) { wrong(`${crash.message.split('\n')[0]} ${crash.at ?? ''}`.trim(), inOther !== turned, () => path, true); },
    run({ exact, same, from, T, U, first, outcomes, before: moment, path, errors: [e, f] }) {
      count.runs++; count.moves += T.length;
      if (same) count.same++;
      if (exact) { count.exact++; if (same) count.sameExact++; }
      // Which floors lead to which, in both together?
      let last = from;
      for (const p of T.slice(0, first)) if (p.on && p.on !== last) { if (last) { const k = `${last}>${p.on}`, q = pairs.get(k) ?? pairs.set(k, { from: last, to: p.on, both: 0, lost: 0, won: 0 }).get(k); q.both++; } last = p.on; }
      for (const [list, mine] of [[e, true], [f, false]]) for (const [message, where] of list) wrong(`${message} (${where})`, mine === turned, () => Object.values(path()).flat());
      if (same) return;
      const [o, u] = outcomes, start = T[Math.max(0, first - 1)] ?? T[0], stood = T.slice(0, first).findLastIndex((p) => p.on), run = { first, length: Math.max(o.end, u.end) - first, path, leave: stood >= 0 ? stood : moment.standing ? 0 : null };
      if (o.floor !== u.floor && last && (o.floor === null || o.floor !== last || u.floor !== last)) for (const [a, b, k] of [[o, u, 'lost'], [u, o, 'won']]) if (a.floor !== null && a.floor !== last) { const key = `${last}>${a.floor}`, q = pairs.get(key) ?? pairs.set(key, { from: last, to: a.floor, both: 0, lost: 0, won: 0 }).get(key); q[k]++; }
      if (!exact) return;
      // Only the first thing that is different counts. What comes later may just follow from it.
      const changed = [];
      if (o.won !== u.won) changed.push(['goal', o.won]);
      for (const id of new Set([...o.got, ...u.got])) if (o.got.has(id) !== u.got.has(id)) changed.push(['item', o.got.has(id), id]);
      if (!!o.hurt !== !!u.hurt) changed.push(['hurt', !!o.hurt, o.hurt ?? u.hurt]);
      if (!changed.length && o.floor !== u.floor) for (const [a, mine] of [[o, true], [u, false]]) if (a.floor !== null && a.floor !== last) changed.push(['landing', mine, a.floor, last]);
      for (const [what, mine, id, base] of changed) add(`${what} ${mine} ${id ?? ''} ${base ?? ''}`, { what, inNew: mine === turned, id, from: base }, { ...run, other: what === 'hurt' && (mine ? u : o).floor });
      if (changed.length) return;
      let gap = 0;
      for (let i = first; i < Math.min(T.length, U.length, first + run.length + 1, first + half); i++) gap = Math.max(gap, Math.hypot(T[i].x - U[i].x, T[i].y - U[i].y, T[i].z - U[i].z));
      const p = T[first] ?? T.at(-1) ?? start, u0 = U[first] ?? U.at(-1), state = p.score !== u0?.score ? 'score' : p.hp !== u0?.hp ? 'health' : p.left !== u0?.left || p.off !== u0?.off ? 'world' : 'path';
      const g = add(`${state} ${p.on ? `on ${p.on}` : `${Math.floor(p.x / 3)},${Math.floor(p.y / 3)},${Math.floor(p.z / 3)}`}`, { what: state, on: p.on, where: { x: p.x, y: p.y, z: p.z } }, run);
      if (gap > g.gap) { g.gap = gap; g.where = { x: p.x, y: p.y, z: p.z }; }
    },
  };
}

// How fast, and how high? These say in one line what thousands of moves would otherwise say in small differences.
async function basics(d) {
  const { info } = d, tps = info.tps, hold = (a, s) => Array(Math.round(s * tps)).fill(a), out = {};
  for (const m of info.moves) { const t = (await d.run(0, [...hold(0, 0.3), ...hold(m.i, 0.5)])).ticks, a = t.at(-4), b = t.at(-1); if (b?.on && a?.on) out[`running ${m.name}`] = (Math.hypot(b.x - a.x, b.z - a.z) * tps) / 3; }
  const jump = info.actions.indexOf('jump');
  if (jump > 0) for (const [name, s] of [['jumping', 0.6], ['a short jump', 0.04]]) { const t = (await d.run(0, [...hold(0, 0.5), ...hold(jump, s), ...hold(0, 1.2 - s)])).ticks, y = t[Math.round(0.5 * tps) - 1]; if (y?.on) out[name] = Math.max(...t.map((p) => p.y)) - y.y; }
  return out;
}

// Moving at random shows where the versions part. What that means for a player shows when the same jump is made a bit earlier or
// later, in every direction, and with a second jump. Returns how many places it looked at.
async function around({ book, crew, info }, tps) {
  const jumps = new Set(info.actions.flatMap((n, i) => (/(^|\+)jump$/.test(n) ? [i] : []))), spots = [], T = tps / 60, can = info.moves.filter((m) => m.jump >= 0);
  const hold = (a, s) => Array(Math.max(1, Math.round(s * tps))).fill(a), press = (a, s) => { const out = hold(a, s); out[0] += FRESH; return out; };
  for (const g of [...book.groups.values()].sort((p, q) => q.n - p.n)) {
    const s = g.samples.find((q) => q.leave !== null && q.path.length > q.leave), w = g.where ?? s?.where;
    if (s && !g.on && spots.length < 5 && !spots.some((o) => o.w && w && Math.hypot(o.w.x - w.x, o.w.y - w.y, o.w.z - w.z) < 2)) spots.push({ s, w });
  }
  for (const { s } of can.length ? spots : []) {
    const back = Math.max(0, s.leave - Math.round(10 * T)), acts = s.path.slice(back), j = acts.findIndex((a, i) => i > 0 && jumps.has(plain(a)) && !jumps.has(plain(acts[i - 1]))), go = acts.slice(0, j > 0 ? j : s.leave - back + 1), list = [];
    if (!go.length) continue;
    // What was seen is often a jump that was much too late already. The one that only just works or fails is a bit earlier.
    const was = plain(acts[j > 0 ? j : go.length - 1]), way = info.moves.find((m) => m.i === was || m.jump === was), ahead = way ? can.filter((m) => m.x * way.x + m.z * way.z > -0.1) : can;
    for (const late of Array.from({ length: 16 }, (_, i) => Math.round((i * 2 - 20) * T))) for (const m of ahead) for (const again of [0, 0.05, 0.2]) {
      if (late < 0 && go.length <= -late) continue;
      list.push([...(late < 0 ? go.slice(0, late) : [...go, ...Array(late).fill(plain(go.at(-1)))]), ...press(m.jump, 0.15), ...(again ? [...hold(m.i, again), ...press(m.jump, 0.15)] : []), ...hold(m.i, 0.8)]);
    }
    await Promise.all(crew.map(async (d, k) => {
      const from = back ? (await d.run(0, s.path.slice(0, back), { save: new Set([back]) })).saved.get(back) : 0;
      if (from !== undefined) for (let i = k; i < list.length; i += crew.length) await d.run(from, list[i], { rest: Math.round(tps * 1.5) });
    }));
  }
  return spots.length;
}

const openAny = (game, level) => (game.open ? game.open(level) : localDriver(game, level));

export async function compareLevel(older, newer, level, { ticks, seed, copies = 2 }) {
  const lone = await Promise.all([older, newer].map((g) => openAny(g, level))), [was, now] = lone.map((d) => d.info);
  const lines = [], notes = [];
  const say = (kind, title, detail, more = {}) => lines.push({ kind, level, title, detail, ...more });
  try {
    // ---- what is in the level, and how the player moves ----
    for (const [name, a, b, id] of [['solid', was.boxes, now.boxes, (q) => q.key], ['thing', was.things, now.things, (q) => q.path], ['mark', was.marks ?? [], now.marks ?? [], (q) => q.path]]) {
      const { to, gone } = match(b, a, id), of = new Map(a.map((q) => [q.id, q]));
      for (const q of gone) notes.push(`gone: ${label(q)}`);
      for (const q of b) { const o = of.get(to.get(q.id)); if (!o) notes.push(`new: ${label(q)}`); else { if (Math.hypot(o.x - q.x, o.y - q.y, o.z - q.z) > 0.05) notes.push(`moved: ${label(o)} -> ${label(q)}`); else if (Math.abs((o.w ?? 0) - (q.w ?? 0)) + Math.abs((o.h ?? 0) - (q.h ?? 0)) + Math.abs((o.d ?? 0) - (q.d ?? 0)) > 0.05) notes.push(`another size: ${label(q)}`); if ((o.use ?? o.kind) !== (q.use ?? q.kind)) notes.push(`${label(q)} counts as "${q.use ?? q.kind}" now, before as "${o.use ?? o.kind}"`); } }
    }
    const [b0, b1] = await Promise.all(lone.map(basics));
    for (const k of new Set([...Object.keys(b0), ...Object.keys(b1)])) if (b0[k] !== undefined && b1[k] !== undefined && Math.abs(b0[k] - b1[k]) > 0.02 * Math.max(b0[k], b1[k], 0.5)) notes.push(`${k}: ${b0[k].toFixed(2)} -> ${b1[k].toFixed(2)} ${k.startsWith('running') ? 'm/s' : 'm high'}`);
    const gone = was.actions.filter((n) => !now.actions.includes(n)), extra = now.actions.filter((n) => !was.actions.includes(n));
    if (gone.length || extra.length) notes.push(`buttons: ${[...gone.map((n) => `no ${n}`), ...extra.map((n) => `also ${n}`)].join(', ')}`);

    // ---- play both, with each of them leading once, because a new way is only found by exploring the new version ----
    const sides = await Promise.all([[older, newer, false], [newer, older, true]].map(async ([a, b, turned]) => {
      const book = makeBook(turned, now.tps / 2), crew = await Promise.all(Array.from({ length: copies }, async () => twin(await openAny(a, level), await openAny(b, level), book)));
      const found = await Promise.all(crew.map((d, i) => search(d, { ticks, seed: `${seed}/compare/${i}` })));
      book.random = { ...book.count };
      return { book, crew, turned, info: crew[0].info, won: found.some((x) => x.seen.won), used: found.reduce((s, x) => s + x.used, 0) };
    }));
    try {
      const spots = await Promise.all(sides.map((s) => around(s, now.tps)));
      const count = sides.reduce((s, { book: { random: c } }) => Object.fromEntries(Object.keys(c).map((k) => [k, (s[k] ?? 0) + c[k]])), {});
      for (const { book, crew, turned, info } of sides) {
        const [a, b] = turned ? [lone[1], lone[0]] : lone, boxes = new Map(info.boxes.map((q) => [q.id, q])), things = new Map(info.things.map((q) => [q.id, q])), keys = (turned ? newer : older).keys;
        const floor = (id) => (boxes.has(id) ? label(boxes.get(id)) : 'something else');
        for (const g of [...book.groups.values()].sort((p, q) => q.n - p.n)) {
          // Play it once more from the very start, without any saved moments, in both.
          let proof = null;
          for (const s of g.samples.slice(0, 3)) {
            const [p, q] = await Promise.all([a.run(0, s.path), b.run(0, s.path.map((n) => (n >= FRESH ? FRESH : 0) + Math.max(0, b.info.actions.indexOf(a.info.actions[plain(n)]))))]), n = Math.min(p.ticks.length, q.ticks.length);
            let i = 0;
            while (i < n && Math.hypot(p.ticks[i].x - q.ticks[i].x, p.ticks[i].y - q.ticks[i].y, p.ticks[i].z - q.ticks[i].z) < 0.02 && p.ticks[i].score === q.ticks[i].score && p.ticks[i].hp === q.ticks[i].hp && p.ticks[i].status === q.ticks[i].status) i++;
            if (i < Math.max(p.ticks.length, q.ticks.length)) { proof = { path: s.path, tick: i, where: p.ticks[Math.min(i, p.ticks.length - 1)] }; break; }
          }
          if (!proof) continue;
          const more = { n: g.n, tick: proof.tick, buttons: buttonsOf(proof.path, info, keys), where: { x: proof.where.x, y: proof.where.y, z: proof.where.z } }, beside = info.boxes.filter((q) => q.id !== g.on).map((q) => [Math.hypot(Math.max(q.x - proof.where.x, proof.where.x - q.x - q.w, 0), Math.max(q.y - proof.where.y - info.height, proof.where.y - q.y - q.h, 0), info.flat ? 0 : Math.max(q.z - proof.where.z, proof.where.z - q.z - q.d, 0)), q]).filter(([far]) => far < info.radius + 0.3).sort((p, q) => p[0] - q[0])[0]?.[1], from = `The versions part near ${at(proof.where)}${beside ? `, next to ${nameOf(beside)}` : ''}`, only = g.inNew ? 'new' : 'old';
          if (g.what === 'landing') { const q = book.pairs.get(`${g.from}>${g.id}`), all = q ? q.both + (g.inNew === turned ? q.lost : q.won) : 0; say(g.inNew ? 'gained' : 'lost', `${g.inNew ? 'New' : 'No longer'}: getting from ${floor(g.from)} to ${floor(g.id)}`, `The same buttons ${g.inNew ? 'now get there, and did not before' : 'got there before, and do not now'}: ${times(g.n)}${all > g.n ? `, of ${all.toLocaleString('en-US')} times that it worked in the ${only} version` : ''}. ${from}.`, more); }
          else if (g.what === 'item') { const t = things.get(g.id); say(g.inNew ? 'gained' : 'lost', `${g.inNew ? 'New' : 'No longer'}: getting ${t ? label(t) : g.id}`, `Only the ${only} version gives it with the same buttons, ${times(g.n)}. ${from}.`, more); }
          else if (g.what === 'hurt') say(g.inNew ? 'lost' : 'gained', `${g.inNew ? 'New' : 'No longer'}: getting hurt by ${g.id}`, `Only in the ${only} version, ${times(g.n)}. ${g.instead.size ? `In the ${g.inNew ? 'old' : 'new'} version the player landed on ${[...g.instead].sort((p, q) => q[1] - p[1]).slice(0, 3).map(([f, n]) => `${boxes.has(f) ? nameOf(boxes.get(f)) : 'something else'} (${n})`).join(', ')} with the same buttons. ` : ''}${from}.`, more);
          else if (g.what === 'goal') say(g.inNew ? 'gained' : 'lost', `${g.inNew ? 'New' : 'No longer'}: finishing the level`, `Only the ${only} version finishes with the same buttons, ${times(g.n)}. ${from}.`, more);
          else if (g.what === 'path') say('path', g.on > 0 ? `On ${floor(g.on)}` : `In the air near ${at(g.where)}`, `${times(g.n)[0].toUpperCase()}${times(g.n).slice(1)}, up to ${g.gap.toFixed(2)} m apart half a second later, but with the same result.${beside ? ` Next to ${nameOf(beside)}.` : ''}`, { ...more, gap: g.gap });
          else say('state', { score: 'The score is different', health: 'The health is different', world: 'Something in the level is different' }[g.what], `${times(g.n)[0].toUpperCase()}${times(g.n).slice(1)}, first near ${at(g.where)}.`, more);
        }
        // Where both are no longer exactly alike, one attempt says nothing, but many of them do.
        for (const q of book.pairs.values()) {
          const lost = turned ? q.won : q.lost, won = turned ? q.lost : q.won;
          if ((lost - won) ** 2 <= 12 * (lost + won) || lines.some((l) => l.pair === `${floor(q.from)}>${floor(q.to)}`) || [...book.groups.values()].some((g) => g.what === 'landing' && g.from === q.from && g.id === q.to)) continue;
          say(won > lost ? 'gained' : 'lost', `${won > lost ? 'Easier' : 'Harder'}: getting from ${floor(q.from)} to ${floor(q.to)}`, `With the same buttons it worked in both ${times(q.both)}, only in the old version ${times(lost)}, and only in the new one ${times(won)}.`, { pair: `${floor(q.from)}>${floor(q.to)}`, n: lost + won });
        }
        for (const e of book.errors.values()) if (!sides.some((s) => (s.book.errors.get(e.message)?.[e.new ? 'old' : 'new'] ?? 0) > 0)) say(e.new ? 'lost' : 'gained', `${e.new ? 'New' : 'No longer'}: the game ${e.crash ? 'crashes' : 'reports an error'}: ${e.message}`, `${times(e.old + e.new)[0].toUpperCase()}${times(e.old + e.new).slice(1)}.`, { n: e.old + e.new, buttons: buttonsOf(e.path, info, keys) });
      }
      const [o, n] = sides;
      // One search can be unlucky, so look longer before saying that there is no way.
      if (o.won !== n.won) { const x = await explore(() => openAny(o.won ? newer : older, level), { ticks, seed: `${seed}/again`, together: (o.won ? newer : older).open ? copies : 1 }); if (x.seen.won) o.won = n.won = true; for (const d of x.crowd ?? [x.d]) d.close(); }
      if (o.won !== n.won) say(n.won ? 'gained' : 'lost', n.won ? 'The level can be finished now' : 'The level could not be finished any more', `Exploring found a way to the goal only in the ${n.won ? 'new' : 'old'} version.`);
      count.closer = sides.reduce((s, { book: b }) => s + b.count.runs - b.random.runs, 0); count.places = Math.max(...spots);
      return { level, name: now.name, count, notes, lines: merge(lines), unit: now.unit, flat: now.flat, info: now };
    } finally { for (const s of sides) for (const d of s.crew) d.close(); }
  } finally { for (const d of lone) d.close(); }
}

// Both sides often find the same thing. Many places where the player only moves a bit differently are one line.
function merge(lines) {
  const out = [];
  for (const l of lines) { const old = out.find((o) => o.title === l.title && o.kind === l.kind); if (old) { if (l.n > (old.n ?? 0)) out[out.indexOf(old)] = l; } else out.push(l); }
  const rank = { lost: 0, gained: 1, state: 2, path: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (b.gap ?? 0) - (a.gap ?? 0) || (b.n ?? 0) - (a.n ?? 0));
}

export async function compareGames(older, newer, { level, runs, seed, out, json }) {
  if (older.space !== '3d' || newer.space !== '3d') throw new Error('Comparing two versions works for platformers: Godot, Unity and web games, and 3D games in JavaScript. For other games, compare the reports of two tests.');
  if (level && !newer.levels.includes(level)) throw new Error(`No level "${level}". Levels: ${newer.levels.join(', ')}`);
  const t0 = Date.now(), levels = level ? [level] : newer.levels.filter((l) => older.levels.includes(l)), results = [], own = (r, text) => ownPlaces(text, { unit: r.unit, down: newer.engine === 'web' || (newer.engine === 'godot' && r.flat) });
  if (older.keys && newer.keys && JSON.stringify(older.keys) !== JSON.stringify(newer.keys)) process.stderr.write(`The buttons are different: ${JSON.stringify(older.keys)} and ${JSON.stringify(newer.keys)}\n`);
  for (const l of levels) {
    process.stderr.write(`  level ${l}: playing both versions...\n`);
    const r = await compareLevel(older, newer, l, { ticks: runs * 200, seed });
    results.push({ ...r, info: undefined, notes: r.notes.map((n) => own(r, n)), lines: r.lines.map((q) => ({ ...q, title: own(r, q.title), detail: own(r, q.detail) })) });
  }
  const report = { meta: { old: older.project ?? older.name, new: newer.project ?? newer.name, seconds: ((Date.now() - t0) / 1000).toFixed(1), levels: levels.length, added: newer.levels.filter((l) => !older.levels.includes(l)), removed: older.levels.filter((l) => !newer.levels.includes(l)) }, levels: results };
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'compare.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  if (json) console.log(JSON.stringify(report)); else print(report, file);
  return results.some((r) => r.lines.length) ? 1 : 0;
}

function print(report, file) {
  const closer = (c) => (c.closer ? ` It then tried ${c.closer.toLocaleString('en-US')} jumps more, around the places where they are different.` : '');
  const HEAD = { lost: 'Worse now, or gone', gained: 'Better now, or new', state: 'Counts differently', path: 'Moves differently, with the same result' };
  for (const r of report.levels) {
    console.log(`\nLevel ${r.level} (${r.name ?? ''}): ${r.count.moves.toLocaleString('en-US')} moves played in both versions, from ${r.count.runs.toLocaleString('en-US')} moments. ${pct(r.count.same, r.count.runs)} went exactly the same.${closer(r.count)}`);
    if (r.notes.length) console.log(`\n  In the level itself:\n${r.notes.slice(0, 20).map((n) => `    ${n}`).join('\n')}${r.notes.length > 20 ? `\n    and ${r.notes.length - 20} more, see ${file}` : ''}`);
    for (const [kind, head] of Object.entries(HEAD)) {
      const list = r.lines.filter((l) => l.kind === kind), most = kind === 'path' ? 4 : 12;
      if (list.length) console.log(`\n  ${head}:\n${list.slice(0, most).map((l) => `  - ${l.title}\n      ${l.detail}${l.buttons ? `\n      Buttons: ${l.buttons.length > 400 ? `${l.buttons.slice(0, 400)}... (see ${file})` : l.buttons}` : ''}`).join('\n')}${list.length > most ? `\n  - and ${list.length - most} more, see ${file}` : ''}`);
    }
    if (!r.lines.length) console.log('  Nothing plays differently.');
  }
  if (report.meta.added.length) console.log(`\nNew levels, not compared: ${report.meta.added.join(', ')}`);
  if (report.meta.removed.length) console.log(`\nLevels that are gone: ${report.meta.removed.join(', ')}`);
  console.log(`\n${report.meta.seconds}s. Everything is in ${path.resolve(file)}. Whether a difference is wanted is for you to decide.`);
}
