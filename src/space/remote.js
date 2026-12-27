// Runs a game in another engine for the explorer. The engine side ("bridge") connects
// back over a local socket and speaks one line of JSON at a time. See docs/ENGINES.md.
import net from 'node:net';
import { indexActions } from './actions.js';

// `launch(port)` starts the engine and returns { child, output } where output() is its recent text.
export async function connect(launch, { buttons, timeout = 60000 }) {
  const server = net.createServer();
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { child, output, cleanup } = launch(server.address().port);
  let socket, waiting = null, gone = null, text = [];
  const fail = (why) => { gone ??= why; waiting?.no(new Error(gone)); waiting = null; };
  child.once('exit', (code) => fail(`The game closed by itself (code ${code}).`));
  child.once('error', (e) => fail(`Could not start the game: ${e.message}`));
  const next = (ms) => new Promise((ok, no) => {
    if (gone) return no(new Error(gone));
    const timer = setTimeout(() => { fail(`The game stopped answering for ${ms / 1000} seconds.`); }, ms);
    waiting = { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } };
  });
  server.once('connection', (s) => {
    socket = s; s.setNoDelay(true); s.setEncoding('utf8');
    s.on('error', () => {});
    s.on('data', (d) => {
      const at = d.indexOf('\n');
      if (at < 0) return void text.push(d);
      const line = text.join('') + d.slice(0, at);
      text = d.length > at + 1 ? [d.slice(at + 1)] : [];
      const w = waiting; waiting = null;
      w?.ok(JSON.parse(line));
    });
  });
  const close = () => {
    const own = output().match(/GREMLIN BUG: .*/g);
    if (own && gone !== 'closed') process.stderr.write(`${[...new Set(own)].join('\n')}\n`); gone ??= 'closed'; try { socket?.end('{"do":"quit"}\n'); } catch {} server.close(); setTimeout(() => child.kill(), 300).unref(); cleanup?.(); };
  let hello;
  try { hello = await next(timeout); } catch (e) { close(); throw new Error(`${e.message}\n${output().slice(-1500)}`); }
  if (hello.error) { close(); throw new Error(hello.error); }
  // One question at a time: several searches may share a game, and answers do not say whose they are.
  let busy = Promise.resolve();
  const ask = (msg) => { const mine = busy.then(() => question(msg)); busy = mine.catch(() => {}); return mine; };
  const question = async (msg) => { const reply = next(timeout); socket.write(`${JSON.stringify(msg)}\n`); const r = await reply; if (r.error) { fail(r.error); throw new Error(r.error); } return r.ok; };
  return { ...hello, ask, close, output, names: Object.keys(buttons) };
}

const pack = (actions) => { const out = []; for (const a of actions) { if (out.length && out.at(-1)[0] === a) out.at(-1)[1]++; else out.push([a, 1]); } return out; };

// Find out which way each direction button really moves the player. That depends on the camera,
// and on the engine: "up" is -z in Godot and +z in Unity.
export async function calibrate(d) {
  const { info } = d, ways = [];
  for (const m of info.moves) {
    const { ticks } = await d.run(0, [...Array(5).fill(0), ...Array(15).fill(m.i)]), a = ticks[7], b = ticks.at(-1);
    if (a && b && ticks.length === 20 && !b.events.length) ways.push([m, b.x - a.x, b.z - a.z]);
  }
  // The best turn, with and without a mirror.
  const fits = [1, -1].map((s) => { let re = 0, im = 0; for (const [m, x, z] of ways) { const mz = m.z * s; re += x * m.x + z * mz; im += z * m.x - x * mz; } return { s, re, im, size: Math.hypot(re, im) }; });
  const best = fits[1].size > fits[0].size * 1.05 ? fits[1] : fits[0];
  if (best.size < 0.2) return d;
  const cos = best.re / best.size, sin = best.im / best.size;
  for (const m of info.moves) { const x = m.x, z = m.z * best.s; m.x = +(x * cos - z * sin).toFixed(4); m.z = +(x * sin + z * cos).toFixed(4); }
  info.mirrored = best.s < 0;
  return d;
}

// When Gremlin itself breaks, that is not a problem of the game.
const ownFault = (e) => { if (/^Gremlin's /.test(e.message)) throw e; };

// Turns what the bridge saw into the same shape the JavaScript driver gives.
export function remoteDriver(link, { level, name }) {
  const { info } = link, names = link.names;
  const boxes = info.boxes, begin = info.start;
  const useOf = new Map(info.things.map((t) => [t.id, t.use]));
  const keysIn = (gone) => gone.split(',').filter((i) => ['key', 'latch'].includes(useOf.get(Number(i)))).map((i) => `k${i}`).join('');
  const needed = info.things.filter((t) => t.use !== 'score' && t.use !== 'enemy').map((t) => t.id), enemies = new Set(info.things.filter((t) => t.use === 'enemy').map((t) => String(t.id)));
  const counts = info.sees.some((s) => s.startsWith('score')), kind = new Map(boxes.map((b) => [b.id, b])), marks = new Map((info.marks ?? []).map((m) => [m.id, m]));
  const convert = (t, before, a) => {
    const [x, y, z, on, hp, score, gone, status, woke, progress, by, off, film] = t, events = [];
    if (hp < before[4]) events.push({ type: 'damage', by: by || 'something', amount: before[4] - hp });
    else if (woke === 1) events.push({ type: 'damage', by: by || 'the fall', amount: 0, fatal: true });
    if (woke) events.push({ type: 'respawn', fresh: woke === 2, at: `${Math.round(x)}, ${Math.round(y)}, ${Math.round(z)}` });
    if (gone !== before[6]) {
      const had = before[6].split(',');
      for (const i of gone.split(',')) if (i && !had.includes(i) && !enemies.has(i)) events.push(['key', 'latch'].includes(useOf.get(Number(i))) ? { type: 'pickup', item: useOf.get(Number(i)) } : { type: 'score', source: Number(i) });
    }
    const c = { x, y, z, hp, on: on || 0, score, node: `${progress}${keysIn(gone)}|${on === -1 ? `?${Math.round(x / 3)},${Math.round(y)},${Math.round(z / 3)}` : on}`, // a floor without a name goes by where it is
      status, off, gains: enemies.size ? gone.split(',').filter((i) => enemies.has(i)).length : 0, left: needed.filter((i) => !gone.split(',').includes(String(i))).join(), events, a };
    if (process.env.GREMLIN_DEBUG) c.dbg = by;
    if (film) {
      const hidden = new Set(gone.split(',')), away = off.split(',');
      const row = (n) => film.find((q) => q[0] === n)?.slice(1) ?? null, eye = row(-1), view = row(-4), looks = new Map(row(-3)?.[0]), texts = film.find((q) => q[0] === -2)?.[1] ?? [];
      c.film = { eye, view, looks, texts, boxes: film.filter((q) => q[0] > 0).map(([id, bx, by, bz, w, h, dd]) => { const b = kind.get(id) ?? marks.get(id - 10000); return [b.kind, bx, by, bz, w ?? b.w, h ?? b.h, dd ?? b.d, id]; }), things: info.things.filter((q) => q.use !== 'enemy' && !hidden.has(String(q.id))).map((q) => [q.kind, q.x, q.y, q.z]), away };
    }
    return c;
  };
  const snapsOf = [begin]; // what the player looked like at each snapshot
  // Some moments cannot be saved (see gremlin_timers.gd). Those are reached by replaying from the last one that could.
  const loose = new Map(); // id -> { from, path }
  const start = (id) => loose.get(id) ?? { from: id, path: [] };
  // Others can be saved, but not put back after the level was loaded again. Then replay those too.
  const origin = new Map(); // id -> { from, acts, end }
  const lost = (id) => { const o = origin.get(id); if (!o) throw new Error(`Gremlin's own mistake: nothing is known about moment ${id}`); const s = start(o.from); loose.set(id, { from: s.from, path: [...s.path, ...o.acts.slice(0, o.end)] }); };
  // Look for a moment just before it that can be saved, so there is less to replay every time.
  const shorten = async (id, from, acts, end) => {
    loose.set(id, { from, path: acts.slice(0, end) });
    const spots = [8, 16, 28, 45, 70, 110, 170, 260, 400].map((n) => end - n).filter((t) => t > 4);
    if (!spots.length) return;
    const r = await link.ask({ do: 'run', from, acts: pack(acts.slice(0, spots[0])), rest: 0, save: Object.fromEntries(spots.map((t) => [t, 1])) });
    if (r.stale) return;
    const good = Object.entries(r.saved).filter(([, i]) => !r.loose.includes(i)).map(([t, i]) => [Number(t), i]).sort((a, b) => b[0] - a[0])[0];
    if (good) { loose.set(id, { from: good[1], path: acts.slice(good[0], end) }); origin.set(good[1], { from, acts, end: good[0] }); }
  };
  const d = {
    link,
    info: {
      level, name, tps: info.tps, flat: info.flat, actions: names, moves: indexActions(names), radius: info.radius, height: info.height, bottom: info.bottom, round: info.round,
      goal: info.goal, boxes: boxes.map((b) => ({ ...b, solid: b.exact !== false })), things: info.things.filter((q) => q.use !== 'enemy'), start: convert(begin, begin, 0), sees: info.sees, player: info.player,
      marks: info.marks ?? [], fullHealth: info.maxHealth ?? null, scene: info.level, unit: info.unit ?? 1, down: !!info.down,
    },
    loose,
    async run(id, actions, { rest = 0, save, film, looks } = {}) {
      let { from, path } = start(id), skip = path.length;
      let r;
      try { r = await link.ask({ do: 'run', from, acts: pack([...path, ...actions]), rest, film: !!film || undefined, places: film === 'places' || undefined, looks, save: save && Object.fromEntries([...save].map((t) => [t + skip, 1])) });
        while (r.stale) {
          lost(from);
          const s = start(from);
          path = [...s.path, ...path]; from = s.from; skip = path.length; loose.set(id, { from, path });
          r = await link.ask({ do: 'run', from, acts: pack([...path, ...actions]), rest, film: !!film || undefined, places: film === 'places' || undefined, looks, save: save && Object.fromEntries([...save].map((t) => [t + skip, 1])) });
        }
      } catch (e) {
        ownFault(e);
        return { ticks: [], saved: new Map(), crash: { message: e.message, action: names[(actions[0] ?? 0) % 1000], at: '' } };
      }
      const acts = [...path, ...actions];
      for (const [t, i] of Object.entries(r.saved)) if (!r.loose.includes(i)) origin.set(i, { from, acts, end: Number(t) });
      for (const id of r.loose) await shorten(id, from, [...path, ...actions], Number(Object.entries(r.saved).find(([, i]) => i === id)[0]));
      let before = snapsOf[id];
      const all = r.ticks;
      r.ticks = all.slice(skip);
      const ticks = r.ticks.map((t, i) => { const c = convert(t, before, actions[i] ?? 0); before = t; return c; });
      // The score often changes a moment before or after the item disappears.
      if (counts) ticks.forEach((t, i) => { for (const e of t.events) if (e.source !== undefined) {
        const last = all[i + skip + 2] ?? all.at(-1), first = all[i + skip - 3] ?? snapsOf[id];
        const amount = last[5] - first[5];
        if (amount <= 0) e.type = 'taken';
        // Only count what this one item gave: nothing else was picked up, and the player did not start over meanwhile.
        const near = all.slice(Math.max(i + skip - 3, 0), i + skip + 3);
        if (all.length > i + skip + 2 && i + skip >= 3 && !near.some((q) => q[8]) && last[6].split(',').length - first[6].split(',').length === 1) e.amount = amount;
      } });
      const saved = new Map(Object.entries(r.saved).map(([t, id]) => { const at = t - skip; snapsOf[id] = all[t - 1]; return [at, id]; }));
      return { ticks, saved, errors: r.errors };
    },
    // What the game does as a whole while these inputs are played, even after the level is over:
    // [[tick, scene, loads, health, lives, score], ...] each time one of them changes.
    // With `signs`, it also says what is on the screen a moment after each load: [[loads, [[name, text], ...]], ...].
    // With `follow`, `steps` says where the player was after another level was loaded: [[tick, x, y, z], ...].
    async diary(actions, { stop, follow, signs } = {}) {
      try { return await link.ask({ do: 'diary', from: 0, acts: pack(actions), stop, follow, signs }); } catch (e) { ownFault(e); if (process.env.GREMLIN_DEBUG) console.error('NO DIARY', level, e.message.slice(0, 600)); return { diary: [], errors: [], crash: { message: e.message } }; }
    },
    // For experiments (src/probe): any buttons, watch any value, change things on purpose. Always from the start of the level.
    probe: (q) => link.ask({ do: 'diary', from: 0, follow: true, ...q }),
    async tries(list, to) {
      const out = [];
      // Not too much at once, or it looks as if the game has stopped answering.
      for (let i = 0; i < list.length;) {
        const batch = [];
        for (let ticks = 0; i < list.length && batch.length < 200 && ticks < 12000; i++) {
          const l = list[i], { from, path } = start(l.from), acts = [...path, ...l.actions];
          batch.push({ from, skip: path.length, acts: pack(acts) }); ticks += acts.length;
        }
        const r = await link.ask({ do: 'tries', to, list: batch });
        for (let k = 0; k < r.length; k++) for (let last = batch[k].from; r[k] === -1;) {
          const l = list[i - batch.length + k], was = start(l.from);
          if (was.from === last) { // not solved yet by an attempt before this one
            lost(last);
            if (l.from !== last) { const s = start(last); loose.set(l.from, { from: s.from, path: [...s.path, ...was.path] }); }
          }
          const s = start(l.from);
          last = s.from;
          [r[k]] = await link.ask({ do: 'tries', to, list: [{ from: s.from, skip: s.path.length, acts: pack([...s.path, ...l.actions]) }] });
        }
        out.push(...r);
      }
      return out.map(Boolean);
    },
    close: link.close,
  };
  return d;
}
