// Experiments: try something in the real game and see what happens. Made for AI agents that read a game's code,
// suspect a mistake, and want proof. See docs/REVIEW.md.
import { FRESH } from '../space/actions.js';
import { buttonsFor } from '../engines/index.js';
import { explore, fullPath } from '../space/explore.js';
import { film, shoot, spread } from './film.js';

const list = (v) => (Array.isArray(v) ? v : [v]);
const OWN = new Set(['t', 's', 'at', 'scene', 'loads', 'health', 'lives', 'score', 'timeScale']);
const round = (n) => Math.round(n * 1000) / 1000;

// "right 0.5, right+jump 0.3, wait 1, p 0.05" -> [[["right"], 25], ...]. "jump!" lets go first, so it counts as a new press. "3t" is three ticks.
export function readButtons(text, tps) {
  const parts = Array.isArray(text) ? text : String(text).split(',').map((s) => s.trim()).filter(Boolean);
  return parts.map((p) => {
    if (Array.isArray(p)) return [list(p[0]), Math.max(1, Math.round(p[1] * tps)), false];
    const m = /^(\S.*?)(!?)\s+([\d.]+)(t?)$/.exec(p);
    if (!m) throw new Error(`"${p}" is not like "right+jump 0.5" (buttons, then seconds, or ticks such as 3t).`);
    return [m[1] === 'wait' ? [] : m[1].split('+'), Math.max(1, m[4] ? Number(m[3]) : Math.round(Number(m[3]) * tps)), !!m[2]];
  });
}

// `onPicture` is called with every picture file that is made, and `out` is where they go.
export async function openLevel(game, name, { fps, out = 'review', onPicture } = {}) {
  const d = await game.open(name, { fps }), { info } = d, tps = info.tps, keys = game.keys;
  const down = game.engine === 'web' || (game.engine === 'godot' && info.flat); // does y grow downwards in this game?
  let seen = null, plain = [], map = null, unit = 1, eye = null;
  const real = (button) => (button[0] === '=' ? [button.slice(1)] : keys[button] ? list(keys[button]) : [button]);

  // Play a whole path from the start of the level. `path`: [[buttons, ticks, fresh], ...], `pokes`: [[tick, change], ...].
  async function play(path, pokes, watch = {}, extra = {}, with_ = d) {
    const sets = [], acts = [], own = Array.isArray(watch) ? Object.fromEntries(watch.map((w) => [w, w])) : watch, names = Object.keys(own);
    for (const [buttons, ticks, fresh] of path) {
      const all = buttons.flatMap(real), key = JSON.stringify(all);
      let i = sets.findIndex((s) => JSON.stringify(s) === key);
      if (i < 0) i = sets.push(all) - 1;
      acts.push([i + (fresh ? FRESH : 0), ticks]);
    }
    const r = await with_.probe({ acts, buttons: sets, pokes: pokes.length ? pokes : undefined, watch: ['@feet', '@scene', '@timeScale', ...Object.values(own)], ...extra });
    if (r.trouble) throw new Error(`The experiment itself does not work: ${r.trouble}`);
    const ticks = [];
    let k = -1;
    for (let i = 0; i < r.watched.length; i++) {
      while (k + 1 < r.diary.length && r.diary[k + 1][0] <= i + 1) k++;
      const [, , loads, health, lives, score] = r.diary[Math.max(k, 0)], [at, scene, timeScale, ...rest] = r.watched[i];
      ticks.push({ t: i + 1, s: round((i + 1) / tps), at, scene, loads, health, lives, score, timeScale, ...Object.fromEntries(names.map((n, j) => [n, rest[j]])) });
    }
    return { ticks, errors: (r.errors ?? []).map(([message, where, t]) => ({ message, where, t })), complaints: (r.complaints ?? []).map(([message, , t]) => ({ message, t })), described: r.described, unit: r.unit, pictures: r.pictures };
  }

  const moment = (path, pokes, from) => {
    const length = path.reduce((n, p) => n + p[1], 0);
    const change = (what) => moment(path, [...pokes, [length, what]], length);
    return {
      path, pokes, length,
      // Things were put in place by hand, so this does not prove that a player can get here.
      get byHand() { return pokes.length > 0; },
      // What happens next with these buttons? Only the new part is in `ticks`; `errors` has everything.
      // With `whole`, the ticks begin at the start of the level.
      async play(buttons, { watch, whole } = {}) {
        const more = readButtons(buttons, tps), full = [...path, ...more], r = await play(full, pokes, watch);
        return result({ ...r, ticks: whole ? r.ticks : r.ticks.slice(from ?? length) }, moment(full, pokes));
      },
      // Pictures of what happens next: one every so many seconds, all on one sheet. `close` follows the player.
      async film(buttons, options = {}) {
        const more = readButtons(buttons, tps), full = [...path, ...more];
        const made = await film({ play: async (extra) => play(full, pokes, {}, extra, await (eye ??= game.open(name, { fps, draw: true }))), from: length, parts: more, tps, out, level: name, ...options });
        onPicture?.(made.file);
        return made;
      },
      // One large picture of the moment after these buttons.
      picture(buttons = 'wait 1t', options = {}) { return this.film(buttons, { ...options, last: true }); },
      // The same as separate pictures: { picture, s, feet, head }, spread evenly over the time.
      async shots(buttons, n = 8, { view } = {}) {
        const more = readButtons(buttons, tps), full = [...path, ...more], long = more.reduce((k, p) => k + p[1], 0);
        const r = await shoot({ play: async (extra) => play(full, pokes, {}, extra, await (eye ??= game.open(name, { fps, draw: true }))), from: length, ticks: spread(length, long, n), view });
        return r.shots.map((q) => ({ ...q, s: (q.tick - length) / tps }));
      },
      // The moment after these buttons, without looking at what happens in between.
      after(buttons) { return moment([...path, ...readButtons(buttons, tps)], pokes); },
      // Put the player's feet somewhere: coordinates of the game itself, or the name of an object with an offset.
      place(where, dx = 0, dy = 0, dz = 0) { const p = typeof where === 'string' ? spot(where) : where; return change({ place: [p[0] + dx, p[1] + dy, ...(p.length > 2 ? [p[2] + dz] : [])] }); },
      set(values) { return change({ set: values }); },
      // On top of something that may have moved since the level began, such as a lift.
      async on(n, dx = 0, dy = 0, dz = 0) {
        const o = named(n, await this.describe()), s = o.shapes?.find((q) => !q.off);
        return change({ place: s ? [(s.min[0] + s.max[0]) / 2 + dx, (down ? s.min[1] : s.max[1]) + (down ? -0.03 : 0.03) * unit + dy, (s.min[2] + s.max[2]) / 2 + dz] : [o.at[0] + dx, o.at[1] + dy, (o.at[2] ?? 0) + dz] });
      },
      call(...what) { return change({ call: what }); },
      async describe() { return (await play([...path, [[], 1, false]], pokes, {}, { describe: true })).described.filter((o) => !o.plain); },
    };
  };
  const result = (r, end) => ({
    ...r, end, last: r.ticks.at(-1),
    // When did this value change? [[seconds since the start of the level, new value], ...]
    changes(name) { const out = []; let old; for (const t of r.ticks) { const v = JSON.stringify(t[name]); if (v !== old) out.push([t.s, t[name]]); old = v; } return out; },
    // Some rows to look at.
    table(every = 0.25, ...some) { const columns = some.length ? some : Object.keys(r.ticks[0] ?? {}).filter((k) => !OWN.has(k)), n = Math.max(1, Math.round(every * tps)); return r.ticks.filter((_, i) => i % n === 0 || i === r.ticks.length - 1).map((t) => `${t.s.toFixed(2)}s at ${t.at?.map((v) => v.toFixed(2)).join(', ') ?? 'nowhere'}${['health', 'lives', 'score'].map((k) => (t[k] === null || t[k] === undefined ? '' : `  ${k} ${t[k]}`)).join('')}${t.loads ? ` ${t.scene} (load ${t.loads})` : ''}${t.timeScale !== 1 && t.timeScale !== undefined ? ` timeScale ${t.timeScale}` : ''}${columns.map((c) => `  ${c} ${JSON.stringify(t[c])}`).join('')}`).join('\n'); },
  });
  const named = (n, seen) => {
    const hits = seen.filter((o) => o.path === n), all = hits.length ? hits : seen.filter((o) => o.name === n), some = all.length ? all : seen.filter((o) => o.path.toLowerCase().includes(n.toLowerCase()));
    if (!some.length) throw new Error(`There is no object called "${n}" in level ${name}. Some that are there: ${seen.slice(0, 400).map((o) => o.path).filter((p) => !p.startsWith('solid ')).sort(() => 0).slice(0, 25).join(', ')}`);
    return some[0];
  };
  // Something without a picture or script of its own can still have the name that was meant.
  const spot = (n) => (plain.find((o) => o.path === n) ?? (seen.some((o) => o.path === n) ? null : plain.find((o) => o.name === n)) ?? named(n, seen)).at;

  // Where can a player get to? Gremlin explores the level by itself, and remembers how it got to every spot.
  async function wander(ticks) {
    const t0 = Date.now(), clock = setInterval(() => process.stderr.write(`  still exploring level ${name} (${Math.round((Date.now() - t0) / 1000)}s)\n`), 60000);
    const x = await explore((how) => game.open(name, how), { ticks, seed: 'probe', together: 3 }).finally(() => clearInterval(clock)), own = buttonsFor(keys), names = Object.keys(own), raw = (p) => [p.x * unit, (down ? -1 : 1) * p.y * unit, (p.z ?? 0) * unit].map(round);
    const path = (note) => { const out = []; for (const a of fullPath(note)) { const last = out.at(-1); if (last && a < FRESH && last.a === a % FRESH) last[1]++; else { const s = [own[names[a % FRESH]], 1, a >= FRESH]; s.a = a % FRESH; out.push(s); } } return out.map((s) => [s[0], s[1], s[2]]); };
    const spots = (x.all ?? [x]).flatMap((y) => y.spots.map((s) => ({ at: raw(s), path: () => path({ from: s.parent, actions: s.actions }), length: s.tick })));
    for (const y of x.all ?? [x]) y.d.close?.();
    const items = info.things.filter((t) => t.use === 'score');
    return { spots, moves: x.used, finished: x.seen.won ? { seconds: round(path(x.seen.won).reduce((n, s) => n + s[1], 0) / tps), buttons: path(x.seen.won).map(([b, n, fresh]) => `${b.join('+') || 'wait'}${fresh && b.length ? '!' : ''} ${n}t`).join(', ') } : null, missed: items.filter((t) => !x.gotCoins.has(t.id)).map((t) => ({ kind: t.kind, at: raw(t) })), items: items.length };
  }

  const start = moment([], []);
  const first = await play([[[], 1, false]], [], {}, { describe: true });
  seen = (first.described ?? []).filter((o) => !o.plain);
  plain = (first.described ?? []).filter((o) => o.plain);
  unit = first.unit ?? 1;
  // Buttons that move the camera but not the player: [name, ...]. Tried out, so names do not matter.
  async function cameraButtons() {
    const used = new Set(Object.values(keys).flat()), turn = async (buttons) => { const { last } = await start.play(buttons, { watch: { eye: '@eye' } }); return last?.eye && last.at && last; }, calm = info.flat ? null : await turn('wait 1');
    const out = [];
    if (calm) for (const k of game.candidates().filter((n) => !used.has(n)).slice(0, 40)) {
      const r = await turn(`=${k} 1`).catch(() => null);
      if (r && r.scene === calm.scene && !r.loads && Math.hypot(...r.at.map((v, i) => v - calm.at[i])) < 0.1 * unit && Math.hypot(...r.eye.map((v, i) => v - calm.eye[i])) > 0.3 * unit) out.push(k);
    }
    return out;
  }
  const inGame = (t) => [t.x * unit, (down ? -1 : 1) * t.y * unit, (t.z ?? 0) * unit].map(round);
  return {
    cameraButtons, items: info.things.filter((t) => t.use === 'score').map((t) => ({ kind: t.kind, at: inGame(t) })), score: info.sees?.find((s) => s.startsWith('score: '))?.slice(7) ?? null,
    closest: null, name, info, tps, unit, down, flat: !!info.flat, objects: seen, start, close() { d.close(); eye?.then((e) => e.close(), () => {}); },
    find: (text) => seen.filter((o) => o.path.toLowerCase().includes(String(text).toLowerCase())),
    place: (...a) => start.place(...a),
    // The moment at one of the spots that explore() found.
    at: (spot) => moment(spot.path(), []),
    // Lets Gremlin explore the level by itself: { spots, items, missed, finished }. `missed` are the items it never got.
    // More `moves` is more thorough. Ask again for more than before to look again.
    async explore(moves = 200000) { if (!map || map.moves < moves * 0.9) map = await wander(moves); return map; },
    // A moment that a player can really get to, without putting anything in place by hand: near an object or a place.
    async reach(where, { near = 2 * unit, moves = 200000 } = {}) {
      const p = typeof where === 'string' ? spot(where) : where, { spots } = await this.explore(moves), far = (s) => Math.hypot(s.at[0] - p[0], s.at[1] - p[1], info.flat ? 0 : s.at[2] - (p[2] ?? 0));
      for (const s of spots.map((q) => [far(q), q]).filter(([f]) => f <= near).sort((a, b) => a[0] - b[0] || a[1].length - b[1].length).slice(0, 8)) {
        const m = moment(s[1].path(), []), r = await m.play('wait 1t');
        if (r.last?.at && Math.hypot(r.last.at[0] - s[1].at[0], r.last.at[1] - s[1].at[1]) < unit) return m;
      }
      const best = spots.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null); // so you can see how close it came
      this.closest = best && { at: best.at, distance: round(far(best)), moves: map.moves };
      return null;
    },
  };
}
