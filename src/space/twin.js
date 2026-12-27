// Plays every move in two versions of a game at the same time, with the same buttons and from the same moment.
// While both have been exactly alike up to there, whatever is different afterwards comes from the change itself.
// The explorer does not notice: a twin has the same functions as any other driver (see local.js and remote.js).
import { FRESH, plain } from './actions.js';

const NEAR = 0.02; // meters: less than this is not a difference
const near = (p, q) => Math.abs(p.x - q.x) < NEAR && Math.abs(p.y - q.y) < NEAR && Math.abs(p.z - q.z) < NEAR;
const place = (o) => ['x', 'y', 'z', 'w', 'h', 'd'].map((k) => Math.round((o[k] ?? 0) * 20)).join();

// Which thing in the other version is this? The same name in the same place, or else the same place, or else the same name.
export function match(mine, other, name) {
  const out = new Map(), free = new Set(other);
  for (const same of [(a, b) => name(a) === name(b) && place(a) === place(b), (a, b) => a.kind === b.kind && place(a) === place(b), (a, b) => name(a) !== undefined && name(a) === name(b)]) {
    for (const a of mine) if (!out.has(a.id)) for (const b of free) if (same(a, b)) { out.set(a.id, b.id); free.delete(b); break; }
  }
  // What is left of the same kind has probably been moved. Then the closest one is the best guess.
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  for (const a of mine) if (!out.has(a.id)) { const b = [...free].filter((q) => q.kind === a.kind).sort((p, q) => far(a, p) - far(a, q))[0]; if (b) { out.set(a.id, b.id); free.delete(b); } }
  return { to: out, gone: [...free] };
}

// What the player gets out of a move, from the moment the versions differ: where they land, what they pick up, whether they are hurt.
function outcome(ticks, from) {
  const o = { floor: null, got: new Set(), hurt: null, won: false, end: from, open: false };
  let air = !ticks[from]?.on;
  for (let i = from; i < ticks.length; i++) {
    const p = ticks[i];
    o.end = i;
    for (const e of p.events) if (e.type === 'damage') o.hurt ??= e.by ?? 'something'; else if (e.type === 'respawn') o.hurt ??= 'a fall'; else if (e.source !== undefined) o.got.add(e.source); else if (e.type === 'pickup') o.got.add(e.item);
    if (p.status === 'won') { o.won = true; break; }
    if (o.hurt || p.status !== 'playing') break;
    if (!p.on) { air = true; o.floor = null; } else { o.floor = p.on; if (air) break; }
  }
  o.open = o.floor === null && !o.won && !o.hurt && ticks.at(-1)?.status === 'playing';
  return o;
}

// a: the version that is explored. b: the other one. Both are drivers. `book` collects what is different.
export function twin(a, b, book) {
  const boxes = match(b.info.boxes, a.info.boxes, (q) => q.key), things = match(b.info.things, a.info.things, (q) => q.path);
  const box = (id) => (id > 0 ? boxes.to.get(id) ?? `new ${id}` : id), // (What only one version has cannot be compared, so it is left out.)
    ids = (list, to) => (list ? String(list).split(',').map((i) => to.get(Number(i)) ?? to.get(i)).filter((i) => i !== undefined).sort().join() : '');
  // Ids are given out in the order of the scene, so the same thing can have another number in the other version.
  const translate = (t) => ({ ...t, on: box(t.on), off: ids(t.off, boxes.to), left: ids(t.left, things.to), events: t.events.map((e) => (e.source !== undefined ? { ...e, source: things.to.get(e.source) ?? `new ${e.source}` } : e)) });
  const mine = [boxes, things].map((m) => new Map([...m.to.values()].map((i) => [i, i]))), own = (t) => ({ ...t, off: ids(t.off, mine[0]), left: ids(t.left, mine[1]) });
  const buttons = a.info.actions.map((n) => b.info.actions.indexOf(n)), press = (list) => list.map((n) => (n >= FRESH ? FRESH : 0) + Math.max(0, buttons[plain(n)]));
  const world = (t) => `${t.off}|${t.left}|${t.hp}|${t.score}|${t.status}`;
  let more = 0;
  // Every saved moment: the same moment in the other version, if there is one, and how to get there.
  const moments = new Map([[0, { twin: 0, exact: true, from: null, acts: [], on: a.info.start.on, standing: !!a.info.start.on }]]);
  const path = (id) => { const parts = []; for (let m = moments.get(id); m; m = m.from === null ? null : moments.get(m.from)) parts.push(m.acts); return parts.reverse().flat(); };

  return {
    ...a, path,
    async run(id, actions, opts = {}) {
      const m = moments.get(id), both = m && m.twin !== null;
      const [r, q] = await Promise.all([a.run(id, actions, opts), both ? b.run(m.twin, press(actions), opts) : null]);
      const keep = (t, i, twin, exact) => moments.set(i, { twin, exact, from: id, acts: actions.slice(0, t).concat(Array(Math.max(0, t - actions.length)).fill(0)), on: r.ticks[t - 1]?.on || m?.on, standing: !!r.ticks[t - 1]?.on });
      if (!both || q.crash || r.crash) {
        if (both && !!q.crash !== !!r.crash) book.crash(q.crash ?? r.crash, !!q.crash, [...path(id), ...actions]);
        for (const [t, i] of r.saved) keep(t, i, null, false);
        return r;
      }
      const T = r.ticks.map(own), U = q.ticks.map(translate), most = Math.min(T.length, U.length);
      let first = 0;
      while (first < most && near(T[first], U[first]) && T[first].on === U[first].on && world(T[first]) === world(U[first])) first++;
      const same = first === T.length && first === U.length;
      let seen = [T, U], played = actions.slice(0, Math.max(T.length, U.length)), outcomes = same ? null : seen.map((t) => outcome(t, first));
      // Somebody who is still falling may land or die a moment later, so go on until it is clear.
      if (!same && outcomes.some((o) => o.open) && more++ < 600) {
        played = [...played, ...Array(Math.max(0, Math.max(T.length, U.length) - played.length) + 3 * a.info.tps).fill(0)];
        const [x, y] = await Promise.all([a.run(id, played), b.run(m.twin, press(played))]);
        if (!x.crash && !y.crash) { seen = [x.ticks.map(own), y.ticks.map(translate)]; outcomes = seen.map((t) => outcome(t, first)); }
      }
      book.run({ exact: m.exact, same, from: m.on, T: seen[0], U: seen[1], first, outcomes, before: moments.get(id), path: () => ({ start: path(id), played }), errors: [r.errors ?? [], q.errors ?? []] });
      for (const [t, i] of r.saved) {
        const j = q.saved.get(t), s = T[t - 1], u = U[t - 1];
        // Not exactly the same any more, but still standing on the same floor in the same world: good enough to compare how often things work.
        const close = s && u && s.on && s.on === u.on && world(s) === world(u) && Math.hypot(s.x - u.x, s.y - u.y, s.z - u.z) < 1;
        keep(t, i, j !== undefined && (t <= first || close) ? j : null, m.exact && t <= first);
      }
      return r;
    },
    close() { a.close(); b.close(); },
  };
}
