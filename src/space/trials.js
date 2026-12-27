// Things a curious tester tries on purpose, because they rarely happen by chance: lose all health to every kind of
// danger, turn around in a hurry, land on a lift that is on its way up, pause the game, and finish a level with
// everything collected.
import { fullPath, search } from './explore.js';
import { FRESH } from './actions.js';

const r1 = (n) => n.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`;
const evenly = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));
const say = (kind) => kind.replaceAll('_', ' ');

export async function trials(x, open, { ticks, seed, remote, summary = {} }) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  const found = [];
  let used = 0;
  if (seen.crash) return { found, used };
  const debug = (...a) => process.env.GREMLIN_DEBUG && console.error('TRIAL', info.level, ...a);
  const add = (type, severity, title, detail, note, evidence = {}) => found.push({ type, severity, level: info.level, title, detail, evidence, actions: note.path ?? fullPath(note), where: note.x === undefined ? null : { x: note.x, y: note.y, z: note.z } });
  const n = (seconds) => Math.max(1, Math.round(seconds * tps)), hold = (a, seconds) => Array(n(seconds)).fill(a), press = (a, seconds) => { const out = hold(a, seconds); out[0] += FRESH; return out; };
  const all = (x.all ?? [x]).flatMap((y) => y.spots.filter((s) => s.snap !== undefined && s.node && s.on > 0).map((s) => ({ s, d: y.d })));
  const run = async (own, id, actions, options) => { const r = await own.run(id, actions, options); used += r.ticks.length; return r; };
  const from = ({ s }, actions) => [...fullPath({ from: s.parent, actions: s.actions }), ...actions];
  const oops = (errors, when, note) => {
    for (const [message, where] of errors ?? []) {
      const key = `${message} ${where}`;
      if (seen.errors.has(key)) continue;
      seen.errors.set(key, {});
      add('script-error', 'high', `The game reports an error on ${L}`, `${message} Source: ${where}. It happened ${when}.`, note);
    }
  };
  const boxes = new Map(info.boxes.map((b) => [b.id, b]));

  await deaths(); await turns(); await lifts(); await pauses(); await everything();
  return { found, used };

  // ---- lose all health to every kind of danger ----
  async function deaths() {
    const ways = info.moves.filter((q) => q.i && !info.actions[q.i].includes('jump'));
    const hits = new Map(); // where every search was hurt, by what
    for (const y of x.all ?? [x]) for (const [by, hit] of y.seen.hits) { const list = hits.get(by) ?? hits.set(by, []).get(by); for (const p of hit.at ?? [hit]) if (!list.some((q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 4)) list.push(p); }
    // Every kind at the same time. The results are put in order afterwards, so that they do not depend on who was faster.
    const all10 = await Promise.all([...hits].slice(0, 10).map(async ([by, spread]) => {
      const errors = [];
      let died = 0, undead = null;
      const roams = (info.marks ?? []).filter((m) => m.moving && m.use === 'hazard' && (m.kind === by || String(m.key ?? '').includes(by)));
      let places = evenly(spread, 5), enough = 3;
      if (!(info.marks ?? []).some((m) => m.kind === by)) { // Nothing like it was there when the level began, so it may have been shot. Then the distance matters.
        const line = all.map(({ s }) => s).filter((s) => spread.some((p) => Math.abs(s.y - p.y) < 1 && Math.hypot(s.x - p.x, s.z - p.z) < 20)), apart = [];
        for (const s of line) if (apart.length < 8 && ![...spread, ...apart].some((p) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) < 3)) apart.push({ x: s.x, y: s.y, z: s.z });
        places = [...evenly(spread, 8), ...apart]; enough = 16;
      }
      for (const p of places) {
        if (died >= enough) break;
        const far = ({ s }) => Math.hypot(s.x - p.x, s.z - p.z) + 2 * Math.abs(s.y - p.y), near = all.filter((q) => far(q) < 8).sort((a, b) => (a.s.hurts ? 0 : 1) - (b.s.hurts ? 0 : 1) || far(a) - far(b));
        const rides = near.find((q) => boxes.get(q.s.on)?.moving);
        for (const q of new Set([...near.slice(0, 2), ...(rides ? [rides] : [])])) {
          const lift = boxes.get(q.s.on)?.moving && q.s.on; // stay on it, whatever happens
          let id = q.s.snap, here = { ...q.s, hp: Infinity }, path = [], low = 0, stuck = 0, end = null, r, aim = p;
          for (let k = 0, last = 0; k < 120 && k - last < 40 && !end; k++) { // walk back to where it hurts, again and again
            const dx = aim.x - here.x, dz = aim.z - here.z, gap = Math.hypot(dx, dz), m = ways.toSorted((a, b) => b.x * dx + b.z * dz - a.x * dx - a.z * dz)[0];
            const act = gap < 0.4 || !m ? 0 : stuck > 1 && m.jump >= 0 ? m.jump : m.i, step = press(act, gap < 0.4 ? 0.4 : Math.min(0.4, Math.max(0.1, gap / 8)));
            r = await run(q.d, id, step, { save: new Set([step.length]), film: (roams.length > 0 || lift) && 'places' });
            path.push(...step.slice(0, r.ticks.length));
            if (r.errors?.length) errors.push([r.errors, { path: from(q, path) }]);
            const t = r.ticks.at(-1);
            if (!t || r.crash) { end = 'crash'; break; }
            const back = r.ticks.some((c) => c.events.some((e) => e.type === 'respawn'));
            if (t.status !== 'playing' || back) { end = 'died'; break; }
            low = t.hp !== null && t.hp <= 0 ? low + step.length : 0;
            stuck = act && Math.hypot(t.x - here.x, t.z - here.z) < 0.1 ? stuck + 1 : 0;
            if (low > 2 * tps) { end = 'undead'; break; }
            if (t.hp < here.hp) last = k;
            here = t; id = r.saved.get(step.length);
            // An enemy does not wait where it was. Go for the nearest one.
            const seen = roams.map((m) => t.film.boxes.find((o) => o[7] === 10000 + m.id) ?? t.film.boxes.find((o) => o[7] === `10000${m.id}`)).filter(Boolean).map((o) => ({ x: o[1] + o[4] / 2, y: o[2], z: o[3] + o[6] / 2 })).sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) + 2 * Math.abs(a.y - t.y) - Math.hypot(b.x - t.x, b.z - t.z) - 2 * Math.abs(b.y - t.y));
            if (seen.length) aim = seen[0];
            const ride = lift && t.film.boxes.find((o) => o[7] === lift);
            if (ride && !seen.length) aim = { x: ride[1] + ride[4] / 2, y: ride[2] + ride[5], z: ride[3] + ride[6] / 2 };
            if (id === undefined) break;
          }
          debug('DEATH', say(by), at(p), end, 'after', path.length, 'health', here.hp);
          if (end === 'died') died++;
          if (end === 'undead' && !undead) { // some games take a moment to die, but nobody walks around meanwhile
            const go = await Promise.all(ways.slice(0, 8).map(async (m) => { const t = (await run(q.d, id, press(m.i, 0.5))).ticks.at(-1); return t && t.status === 'playing' && t.hp <= 0 ? Math.hypot(t.x - here.x, t.z - here.z) : 0; }));
            if (Math.max(...go) > 1) undead = { by, here, path: from(q, path) };
          }
          if (end) break;
        }
      }
      return { by, errors, undead };
    }));
    for (const { by, errors } of all10) for (const [list, note] of errors) oops(list, `while ${say(by)} hurt the player`, note);
    const undead = all10.find((q) => q.undead)?.undead;
    if (undead) add('undead', 'high', `The player lives on without any health on ${L}`, `After ${say(undead.by)} took the last health, the health is ${Math.round(undead.here.hp * 100) / 100}, but the player does not die and can still walk around.`, { path: undead.path, ...undead.here }, { by: undead.by, health: undead.here.hp });
  }

  // ---- turn around in a hurry ----
  // People press the new direction before they let go of the old one.
  async function turns() {
    const both = info.actions.indexOf('both'), e = info.moves.find((m) => m.name === 'e'), w = info.moves.find((m) => m.name === 'w');
    if (both < 0 || !e || !w) return;
    const bad = [];
    let good = 0;
    for (const q of evenly(all.filter(({ s }) => boxes.get(s.on) && !boxes.get(s.on).moving), 24)) for (const [a, b] of [[e, w], [w, e]]) {
      const lap = press(a.i, 0.3), hasty = [...lap, ...hold(both, 0.07), ...hold(b.i, 0.7)], clean = await run(q.d, q.s.snap, hasty.map((c) => (c === both ? b.i : c))), r = await run(q.d, q.s.snap, hasty);
      if (clean.ticks.length !== hasty.length || r.ticks.length !== hasty.length || [...clean.ticks, ...r.ticks].some((t) => !t.on || t.events.length)) continue;
      const went = (t) => { const p = t.at(-1 - n(0.35)), z = t.at(-1); return (z.x - p.x) * b.x + (z.z - p.z) * b.z; }, normal = went(clean.ticks), now = went(r.ticks);
      if (normal < 1) continue;
      if (now < 0.15 * normal) bad.push({ q, path: from(q, hasty), t: r.ticks.at(-1), names: [a.name, b.name] }); else good++;
      if (bad.length + good >= 10) break;
    }
    debug('TURN', 'bad', bad.length, 'good', good);
    if (bad.length < 3 || bad.length < 2 * good) return;
    const names = { e: 'right', w: 'left' }, { path, t, names: [a, b] } = bad[0];
    add('turn-stops', 'high', `Turning around quickly stops the player on ${L}`, `Hold ${names[a]}, press ${names[b]}, and only then let go of ${names[a]}: the player stands still, although ${names[b]} is still held down. That is how most people turn around. It happened ${bad.length} of ${bad.length + good} times.`, { path, x: t.x, y: t.y, z: t.z }, { times: bad.length, of: bad.length + good });
  }

  // ---- land on a lift that is on its way up, or down ----
  async function lifts() {
    const jump = info.actions.indexOf('jump');
    if (jump < 0) return;
    const film = (await run(d, 0, Array(30 * tps).fill(0), { film: 'places' })).ticks, row = (t, id) => t.film.boxes.find((o) => o[7] === id);
    for (const b of info.boxes.filter((q) => q.moving && q.kind !== 'crumble' && q.solid !== false)) {
      const ys = film.map((t) => row(t, b.id)?.[2]).filter(Number.isFinite);
      if (!ys.length || Math.max(...ys) - Math.min(...ys) < 0.8) continue;
      const on = all.filter(({ s }) => s.on === b.id), fell = [];
      let landed = 0;
      const ways = [];
      // It may only happen now and then, so hop at many moments, and higher or lower each time.
      const waits = [0.02, 0.7, 1.5, 2.6, 4], hops = evenly(on, 16).flatMap((q, i) => [0, 1, 2, 3, 4, 5].map((k) => ({ q, wait: waits[(i + k) % 5], up: n(0.02 + 0.055 * ((i * 5 + k * 3) % 6)) })));
      for (const { q, wait, up } of hops) ways.push({ q, wait, path: [...hold(0, wait), ...Array(up).fill(jump).map((a, i) => a + (i ? 0 : FRESH)), ...hold(0, 1.6)] });
      await Promise.all(ways.map(async (w) => { w.t = (await run(w.q.d, w.q.s.snap, w.path, { film: 'places' })).ticks; }));
      for (const { q, wait, path, t } of ways) {
        const off = t.findIndex((p, i) => i >= n(wait) && !p.on);
        if (off < 0 || t.length < path.length || t.slice(0, off).some((p) => p.on !== b.id)) continue;
        for (let i = off + 1; i < t.length; i++) {
          const p = t[i], was = row(t[i - 1], b.id), o = row(p, b.id);
          const stays = t.slice(i, i + n(0.15)).filter((c) => c.on === b.id).length > n(0.15) / 2; // brushing past it is not landing
          if (stays) { landed++; break; }
          if (p.on && p.on !== b.id || p.events.length || !was || !o) break;
          const inside = (o, p) => p.x > o[1] + 0.2 * info.radius && p.x < o[1] + o[4] - 0.2 * info.radius && (info.flat || p.z > o[3] + 0.2 * info.radius && p.z < o[3] + o[6] - 0.2 * info.radius);
          if (inside(o, p) && inside(was, t[i - 1]) && t[i - 1].y >= was[2] + was[5] - 0.12 * info.height && p.y < o[2] + o[5] - 0.05) {
            // Some games push the player back up a moment later.
            const later = t.slice(i, i + n(0.25)), up = o[2] > was[2];
            if (!later.slice(n(0.1)).some((c) => c.on === b.id) && later.at(-1).y < row(later.at(-1), b.id)?.[2] + b.h - 0.3) fell.push({ path: from(q, path.slice(0, i + n(0.25))), t: later.at(-1), up }); else landed++;
            break;
          }
        }
      }
      debug('LIFT', b.id, at(b), 'spots', on.length, 'landed', landed, 'fell', fell.length, 'on the way up', fell.filter((f) => f.up).length);
      if (fell.length < 3) continue;
      const up = fell.filter((f) => f.up).length, how = up >= 0.8 * fell.length ? ' while it goes up' : up <= 0.2 * fell.length ? ' while it goes down' : '';
      add('falls-through', 'high', `The player falls through a moving platform on ${L}`, `Jumping on the spot on the moving platform around ${at(b)}${how}, the player went straight through it ${fell.length} of ${fell.length + landed} times instead of landing.`, { path: fell[0].path, x: fell[0].t.x, y: fell[0].t.y, z: fell[0].t.z }, { platform: b.id, times: fell.length, of: fell.length + landed });
      return;
    }
  }

  // ---- pause ----
  async function pauses() {
    const pause = info.actions.indexOf('pause'), jump = info.actions.indexOf('jump');
    if (pause < 0) return;
    const rows = (t) => new Map([['the player', [t.x, t.y, t.z]], ...t.film.boxes.map((o) => [`b${o[7]}`, o.slice(1, 4)])]);
    const apart = (a, b) => Math.max(...a.map((q, i) => Math.abs(q - b[i])));
    const lead = [...hold(0, 0.7), ...(jump >= 0 ? press(jump, 0.15) : hold(0, 0.15)), ...hold(0, 0.05)], tap = press(pause, 0.05), rest = 2, later = hold(0, 1.5);
    const plain = (await run(d, 0, [...lead, ...hold(0, 2)], { film: 'places' })).ticks, path = [...lead, ...tap, ...hold(0, rest), ...tap, ...later], t = (await run(d, 0, path, { film: 'places' })).ticks;
    if (t.length < path.length || plain.length < lead.length + n(2)) return debug('PAUSE', 'ended early', t.length, path.length);
    const a = lead.length + tap.length + n(0.1), b = lead.length + tap.length + n(rest) - 1, moves = [...rows(plain.at(-1))].filter(([k, p]) => plain.some((q) => rows(q).get(k) && apart(rows(q).get(k), p) > 0.3)).map(([k]) => k);
    const still = (k) => apart(rows(t[a]).get(k), rows(t[b]).get(k)) < 0.02;
    // This is only a pause button if the player hangs in the air meanwhile.
    if (!moves.includes('the player') || !still('the player')) return debug('PAUSE', 'does not pause', moves.join());
    const go = b + 1 + tap.length, name = (k) => (k === 'the player' ? k : `the ${say(boxes.get(Number(k.slice(1)))?.kind === 'mover' ? 'moving platform' : boxes.get(Number(k.slice(1)))?.kind ?? 'platform')} around ${at(boxes.get(Number(k.slice(1))) ?? info.start)}`);
    // Afterwards everything has to go on from where it was. The buttons take a few ticks, so look for the best fit.
    let best = null;
    for (let o = lead.length - 3; o <= lead.length + 2 * tap.length + 4; o++) {
      const off = moves.map((k) => [k, Math.max(...[0, 10, 20, 30].map((i) => { const p = rows(t[go + i]).get(k), q = plain[o + i] && rows(plain[o + i]).get(k); return p && q ? apart(p, q) : 0; }))]), good = off.filter(([, e]) => e < 0.12).length;
      if (!best || good > best.good) best = { good, off };
    }
    const wrong = best.off.filter(([, e]) => e > 0.5).sort((p, q) => q[1] - p[1]), creeping = moves.filter((k) => !still(k));
    debug('PAUSE', 'moves', moves.length, 'creeping', creeping.join(), 'wrong', wrong.map(([k, e]) => `${k} ${e.toFixed(2)}`).join());
    if (creeping.length) add('pause-leak', 'high', `Pausing does not stop everything on ${L}`, `While the game is paused, the player hangs in the air, but ${name(creeping[0])} keeps moving${creeping.length > 1 ? `, and so do ${creeping.length - 1} other things` : ''}.`, { path: path.slice(0, b + 1), x: t[b].x, y: t[b].y, z: t[b].z }, { moving: creeping.length });
    else if (wrong.length && best.good) add('pause-leak', 'high', `Time goes on while ${L} is paused`, `After a pause of ${rest} seconds, ${name(wrong[0][0])} is suddenly ${r1(wrong[0][1])} m away from where it was${wrong.length > 1 ? `, and ${wrong.length - 1} other things jumped as well` : ''}. Everything stood still during the pause, but the clock behind it did not.`, { path: path.slice(0, go + 1), x: t[go].x, y: t[go].y, z: t[go].z }, { jumped: wrong.length });
  }

  // ---- finish with everything collected ----
  async function everything() {
    const coins = new Map(info.things.filter((q) => q.use === 'score').map((q) => [q.id, q]));
    if (!d.diary || !seen.won || coins.size < 2 || (x.gotCoins?.size ?? 0) < coins.size) return debug('ALL', 'not possible', x.gotCoins?.size, 'of', coins.size);
    const look = async (path) => { const t = (await run(d, 0, path)).ticks, got = new Set(); for (const p of t) for (const e of p.events) { if (e.type === 'respawn') return null; if (coins.has(e.source)) got.add(e.source); } return { path: path.slice(0, t.length), got, end: t.at(-1) }; };
    // Begin with the winning run that has the most.
    let best = null;
    for (const w of new Set([seen.won, seen.safest, ...seen.wins.slice(0, 8)])) { const q = w && await look(fullPath(w)); if (q?.end?.status === 'won' && (!best || q.got.size > best.got.size)) best = q; }
    if (!best) return;
    const budget = ticks * 1.5, team = remote ? 3 : 1, crew = await Promise.all(Array.from({ length: best.got.size < coins.size ? team : 0 }, () => open()));
    let spent = 0;
    const hunt = async (path, options) => {
      const race = {}, tries = await Promise.all(crew.map((own, i) => search(own, { ticks: Math.min(budget / 5, budget - spent), seed: `${seed}/all/${path.length}/${i}`, after: path, stopOnWin: true, race, ...options })));
      used += tries.reduce((s, r) => s + r.used, 0); spent += Math.max(...tries.map((r) => r.used));
      const won = tries.map((r) => r.seen.won).filter(Boolean).sort((a, b) => fullPath(a).length - fullPath(b).length)[0];
      return won && look(fullPath(won));
    };
    try { best = await collect(best); } finally { for (const own of crew) own.close(); }
    async function collect(best) {
    if (best.got.size < coins.size) {
      // Follow it to where it comes closest to the first missing item. Fetch that one, and from there on the rest one
      // by one, in the order in which the run comes past them.
      const t = (await run(d, 0, best.path)).ticks, when = new Map(), gap = (p, c) => Math.hypot(p.x - c.x, 1.5 * (p.y - c.y), p.z - c.z);
      for (const c of coins.values()) { const i = t.findIndex((p) => p.events.some((e) => e.source === c.id)); when.set(c.id, i >= 0 ? i : t.reduce((k, p, j) => (gap(p, c) < gap(t[k], c) ? j : k), 0)); }
      const first = Math.min(...[...coins.keys()].filter((k) => !best.got.has(k)).map((k) => when.get(k))), cut = t.findLastIndex((p, i) => i <= first && p.on && p.status === 'playing');
      if (cut < 0) return;
      best = await look(best.path.slice(0, cut + 1));
      while (best && best.got.size < coins.size && spent < budget) {
        const [next] = [...coins.values()].filter((c) => !best.got.has(c.id)).sort((a, b) => when.get(a.id) - when.get(b.id)), more = await hunt(best.path, { aim: next, want: next.id });
        debug('ALL', best.got.size, 'of', coins.size, 'next', next.id, at(next), more ? 'got it' : 'no way', 'spent', spent);
        if (!more || more.got.size <= best.got.size) return null;
        best = more;
      }
      return best?.got.size === coins.size && hunt(best.path, { aim: info.goal });
      }
      return best;
    }
    if (best?.end?.status !== 'won' || best.got.size < coins.size) return debug('ALL', 'not finished');
    const path = [...best.path, ...hold(best.path.at(-1) % FRESH, 0.2), ...hold(0, 10)], r = await d.diary(path, { stop: true }), own = r.diary[0]?.[1], last = r.diary.at(-1);
    used += r.ticks ?? 0;
    debug('ALL', 'finished with', best.got.size, 'errors', JSON.stringify(r.errors), 'next', last?.[1], summary.next);
    if (r.crash) add('crash', 'high', `The game crashes after ${L}`, `The game stopped after the player reached the goal with everything collected: ${r.crash.message}`, { path });
    oops(r.errors, 'when the player reached the goal with everything collected', { path: path.slice(0, r.ticks ?? path.length) });
    if (!r.crash && summary.next && summary.next !== 'again' && last?.[1] === own && !last[2]) add('stuck-after-goal', 'high', `Finishing ${L} with everything collected does not lead on`, `Normally the next level opens after the goal. When the player had collected all ${coins.size} things, nothing happened for 10 seconds.`, { path });
  }
}
