// Finds out what everything in a level is by trying it, because names differ from game to game. Press a button: who
// moves? Put the player on a thing: does it hurt, disappear, open the next level? Names are only used for what this
// does not settle. (Web games do the same in their own way, see web/survey.js.)
import { openLevel } from '../probe/level.js';

const HINT = { health: /health|hp\b|hearts?\b|hit_?points|energy|vitality/i, lives: /lives|life|tries|continues/i, score: /score|points|coins?|gems?|stars?|collect|count|total/i };
export class WrongMap extends Error {}
const debug = (...a) => process.env.GREMLIN_DEBUG && console.error('LEARN', ...a);
const last = (k) => k.split('.').at(-1);

// What a thing can be, as people write it in "things" in gremlin.json.
export const ROLES = { goal: 'goal', hazard: 'hazard', enemy: 'enemy', item: 'score', key: 'key', checkpoint: 'checkpoint', spring: 'spring', nothing: 'none' };
export const roleName = (role) => Object.keys(ROLES).find((k) => ROLES[k] === role) ?? role;

// `things`: what somebody who knows the game says things are. That is not tried out any more. `trying`: false uses only that.
export async function learn({ info, ask }, { engine, level, keys, candidates = [], fixed = {}, known = {}, things = {}, trying = true }) {
  for (const [name, is] of Object.entries(things)) if (!(is in ROLES)) throw new WrongMap(`In "things", "${name}" is "${is}". It has to be one of: ${Object.keys(ROLES).join(', ')}.`);
  const L = await openLevel({ engine, keys, open: async () => ({ info, probe: (q) => ask({ do: 'diary', from: 0, follow: true, ...q }), close() {} }) }, level);
  const { unit, down, flat, tps } = L, up = down ? -1 : 1, tall = info.height * unit, found = { keys: { ...keys }, roles: {}, taken: {}, kinds: [] };
  const where = (o) => (engine === 'godot' ? `@${o.path}@.global_position` : `@${o.path}@.transform.position`), here = (o) => (engine === 'godot' ? `@${o.path}@.visible and @${o.path}@.is_inside_tree()` : `@${o.path}@.activeInHierarchy`);
  const height = (p) => up * p[1], flatly = (a, b) => (flat ? [a[0] - b[0], 0] : [a[0] - b[0], a[2] - b[2]]), size = (v) => Math.hypot(...v);

  const byPath = new Map(L.objects.map((o) => [o.path, o])), stem = (n) => n.replace(/\s*\(\d+\)$/, '').replace(/[\s_-]*\d+$/, '');
  // The thing with a script that this one is a part of, and where in it.
  const above = (o) => { const p = o.path.split('/'); for (let i = p.length - 1; i > 0; i--) { const q = byPath.get(p.slice(0, i).join('/')); if (q?.scripts) return [q, p.slice(i).map(stem).join('/')]; } return null; };
  // All the names somebody could use for this, the most exact first.
  const namesOf = (o) => { const owner = above(o), own = (q) => (q?.scripts ?? []).flatMap((s) => [s.script, `${s.script}.gd`, `${s.script}.cs`]); return [o.path, o.name, stem(o.name), ...own(o), ...own(owner?.[0]).flatMap((s) => [`${s}/${owner[1]}`, ...(o.scripts ? [] : [s])]), ...(o.tag?.split('+') ?? [])]; };
  const said = (o) => { const n = namesOf(o).find((q) => things[q]); return n && things[n]; };

  // ---- which buttons do what, and who is the player? ----
  const hinted = L.objects.find((o) => o.player), seen = new Set();
  if (!trying) { for (const o of L.objects) { const is = said(o); if (is) found.roles[o.path] = ROLES[is]; } return found; }
  const bodies = [hinted, ...L.objects.filter((o) => o !== hinted && (engine === 'godot' ? /^(CharacterBody|RigidBody)/.test(o.body ?? '') : /^(Dynamic|Kinematic)/.test(o.body ?? '') || o.shapes?.some((s) => s.type === 'CharacterController')))].filter((o) => o && !seen.has(o.path) && seen.add(o.path)).slice(0, 40);
  const watch = Object.fromEntries(bodies.map((o, i) => [`b${i}`, where(o)])), press = (...parts) => L.start.play([[[], 0.4], ...parts], { watch });
  const quiet = await press([[], 0.5]);
  const effect = (r, base = quiet) => ({ loads: r.last.loads, stopped: r.last.timeScale === 0, moves: bodies.map((_, i) => {
    const a = r.last[`b${i}`], b = base.last[`b${i}`];
    if (!Array.isArray(a) || !Array.isArray(b)) return { way: [0, 0], far: 0, up: 0 };
    const way = flatly(a, b).map((v) => v / unit);
    return { way, far: size(way), up: Math.max(...r.ticks.map((t, k) => (Array.isArray(t[`b${i}`]) && Array.isArray(base.ticks[k]?.[`b${i}`]) ? (height(t[`b${i}`]) - height(base.ticks[k][`b${i}`])) / unit : 0))) };
  }) });
  const attempt = async (names) => effect(await press([[names].flat().map((k) => `=${k}`), 0.5])), one = (k) => [k].flat()[0];
  const against = (a, b) => a.far > 0.2 && b.far > 0.2 && (a.way[0] * b.way[0] + a.way[1] * b.way[1]) / (a.far * b.far) < -0.7;
  let who = hinted ? 0 : -1, jumpHeight = 0;
  // The buttons that go by their names are often right. Then there is nothing to look for.
  const [l, r, j] = [await attempt(one(keys.left)), await attempt(one(keys.right)), keys.jump ? await attempt(one(keys.jump)) : null];
  const sides = who >= 0 && against(l.moves[who], r.moves[who]), depth = flat || (keys.up && keys.down && against((await attempt(one(keys.up))).moves[who] ?? { far: 0 }, (await attempt(one(keys.down))).moves[who] ?? { far: 0 }));
  if (sides && j) jumpHeight = j.moves[who].up;
  if (!sides || !depth || jumpHeight < 0.3) {
    const tried = [];
    for (const k of [...new Set([keys.left, keys.right, keys.up, keys.down, keys.jump, ...candidates].flat().filter(Boolean))].slice(0, 60)) tried.push({ k, ...await attempt(k) });
    const useful = tried.filter((t) => !t.loads && !t.stopped);
    const score = (i) => { const act = useful.filter((t) => t.moves[i].far > 0.2 || t.moves[i].up > 0.3); return act.some((a) => act.some((b) => against(a.moves[i], b.moves[i]))) ? act.length + (i === 0 && hinted ? 0.5 : 0) : 0; };
    const best = bodies.map((_, i) => [score(i), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])[0];
    if (best?.[0]) {
      who = best[1];
      const me = (t) => t.moves[who], name = (t, re) => (re.test(t.k) ? 1 : 0), pairs = [];
      for (const a of useful) for (const b of useful) if (a !== b && against(me(a), me(b))) pairs.push([a, b, Math.min(me(a).far, me(b).far) + 0.5 * (name(a, /left|^a$|:a$/i) + name(b, /right|^d$|:d$/i)) - (flat && me(a).way[0] > 0 ? 100 : 0)]);
      pairs.sort((a, b) => b[2] - a[2]);
      const side = pairs[0], across = flat ? null : pairs.find(([a, b]) => Math.abs(me(a).way[0] * me(side[0]).way[0] + me(a).way[1] * me(side[0]).way[1]) < 0.35 * me(a).far * me(side[0]).far && a !== side[0] && b !== side[1]);
      if (!sides) { found.keys.left = side[0].k; found.keys.right = side[1].k; }
      if (!flat && across && (!depth || !sides)) { found.keys.up = across[0].k; found.keys.down = across[1].k; }
      if (flat && !sides) { delete found.keys.up; delete found.keys.down; for (const [d, k] of [['up', keys.up], ['down', keys.down]]) if (k && ![side[0].k, side[1].k].includes(one(k))) found.keys[d] = k; }
      const taken = [found.keys.left, found.keys.right, found.keys.up, found.keys.down].flat();
      if (jumpHeight < 0.3 || !sides) { const jump = useful.filter((t) => me(t).up > 0.3 && !taken.includes(t.k)).sort((a, b) => me(b).up - me(a).up || name(b, /jump|space/i) - name(a, /jump|space/i))[0]; if (jump) { found.keys.jump = jump.k; jumpHeight = me(jump).up; } }
      if (!found.keys.pause) { const p = tried.find((t) => t.stopped); if (p) found.keys.pause = p.k; }
      // What is left may be a dash, or something that only works near the right thing.
      const rest = useful.filter((t) => ![...taken, found.keys.jump, found.keys.pause].flat().includes(t.k) && me(t).far < 0.2 && me(t).up < 0.3), own = [found.keys.extra ?? []].flat(), plain = effect(await press([[`=${one(found.keys.right)}`], 0.7])), strong = [];
      for (const t of rest) { const e = effect(await press([[`=${one(found.keys.right)}`], 0.3], [[`=${one(found.keys.right)}`, `=${t.k}`], 0.4])); if (Math.abs(e.moves[who].far - plain.moves[who].far) > 0.25 || e.moves[who].up > 0.3) strong.push(t.k); }
      const extra = [...new Set([...strong, ...own.filter((k) => rest.some((t) => t.k === k)), ...rest.map((t) => t.k).filter((k) => candidates.includes(k) && !/^ui_/.test(k))])].slice(0, 2);
      if (extra.length) found.keys.extra = extra; else delete found.keys.extra;
    }
    debug(level, 'buttons', JSON.stringify(found.keys), 'player', bodies[who]?.path);
  }
  Object.assign(found.keys, fixed);
  const player = bodies[who];
  if (!player) return found;
  if (player !== hinted) { found.player = player.path; found.playerScript = player.scripts?.[0]?.script; return found; } // everything else was measured with the wrong one, so begin again

  // ---- the kinds of things to touch ----
  const kinds = new Map();
  for (const o of L.objects) {
    if (o === player || o.path.startsWith(`${player.path}/`) || !o.shapes?.some((s) => s.trigger) || o.tiles) continue;
    const is = said(o);
    if (is) { found.roles[o.path] = ROLES[is]; continue; }
    const owner = above(o), traits = (q) => (q?.scripts ?? []).map((s) => [s.script, Object.entries(s.values ?? {}).filter(([, v]) => Number.isInteger(v) || typeof v === 'boolean' || /^\w+\.\w+$/.test(v))]); // (the last one is a choice from a list, such as Kind.Coin)
    const key = JSON.stringify([traits(o), owner && [traits(owner[0]), owner[1]], (o.signals ?? []).map((s) => s.replace(/\d+/g, '')), o.layer, o.tag, o.scripts || owner || o.signals ? '' : stem(o.name)]);
    (kinds.get(key) ?? kinds.set(key, []).get(key)).push(o);
  }
  const shapeOf = (o) => o.shapes.find((s) => s.trigger && !s.off) ?? o.shapes.find((s) => s.trigger), floorOf = (s) => (down ? s.max[1] : s.min[1]), topOf = (s) => (down ? s.min[1] : s.max[1]);
  const on = (o) => { const s = shapeOf(o), h = Math.abs(s.max[1] - s.min[1]), y = h > 4 * tall ? topOf(s) - up * tall : floorOf(s) + up * 0.05 * unit; return [(s.min[0] + s.max[0]) / 2, y, (s.min[2] + s.max[2]) / 2]; };

  // ---- touch one of them, and see what changes that would not have changed otherwise ----
  const T = Math.round(0.3 * tps), QUICK = Math.round(0.25 * tps), LONG = 6.4, numbers = { n: '@numbers' };
  const calm = await L.start.play([[[], LONG + 0.4]], { watch: numbers }), ready = L.start.after([[[], 0.3]]);
  const calmOwn = (o) => Object.fromEntries((o.scripts ?? []).flatMap((s) => Object.entries(s.values ?? {}).filter(([, v]) => typeof v === 'boolean')));
  const jump3 = (a, b) => a && b && Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0)) > 2.5 * unit;
  const stayed = (m, at, times) => { for (let n = 0; n < times; n++) m = m.after([[[], 0.2]]).place(at); return m; };
  // With `stay`, the player is put back again and again for five seconds, for things that come and go.
  async function touch(o, { seconds = 1, set = null, at = on(o), stay = false } = {}) {
    let m = (set ? ready.set(set) : ready).place(at);
    if (stay) m = stayed(m, at, 24);
    const watch = { ...numbers, here: here(o), own: `@own ${o.path}` }, r = await m.play([[[], stay ? 0.2 : seconds]], { watch, whole: stay });
    if (stay) r.ticks = r.ticks.slice(T);
    // It may not be there at this moment anyway.
    const gone = r.last.here !== true && (await ready.play([[[], stay ? 5 : seconds]], { watch: { here: here(o) } })).last.here === true;
    const t = { o, r, late: stay, blinks: !gone && r.ticks.some((q) => q.here !== true), changed: new Map(), loads: r.last.loads, scene: r.last.scene !== calm.last.scene, gone, rise: 0, back: null, once: null, fell: false };
    // Some things stay after they were taken, and only remember it.
    if (!gone && r.last.own && typeof r.last.own === 'object') t.once = Object.keys(r.last.own).find((k) => r.last.own[k] === true && r.ticks[0].own?.[k] !== undefined && r.ticks.slice(QUICK).every((q) => q.loads || q.own?.[k] === true) && (r.ticks[0].own[k] === false || !Object.keys(calmOwn(o)).length || calmOwn(o)[k] === false)) ?? null;
    // Did the player fall a long way first? Then that is what started the level again.
    const end = r.ticks.findIndex((q) => q.loads), low = r.ticks.slice(0, end < 0 ? undefined : end).filter((q) => q.at).at(-1);
    t.fell = !!low && (height(at) - height(low.at)) / unit > 3;
    for (const k of Object.keys(r.ticks[0].n ?? {})) {
      const from = set?.[k] ?? calm.ticks[T - 1].n[k], i = r.ticks.findIndex((q, n) => q.n && q.n[k] !== from && (set || q.n[k] !== calm.ticks[T + n]?.n?.[k]));
      if (i < 0 || from === undefined) continue;
      const after = r.ticks.slice(i, i + Math.round(0.15 * tps)).map((q) => q.n?.[k]);
      t.changed.set(k, { at: i, from, to: after.at(-1), by: typeof from === 'number' ? Math.round((after.at(-1) - from) * 1000) / 1000 : null, steady: new Set(after).size <= 2 });
    }
    for (let i = 1; i < r.ticks.length && !t.back && !stay; i++) {
      if (jump3(r.ticks[i - 1].at, r.ticks[i].at)) t.back = { i, at: r.ticks[i].at };
      else if (r.ticks[i].at) t.rise = Math.max(t.rise, (height(r.ticks[i].at) - height(at)) / unit);
    }
    return t;
  }
  const tests = [];
  for (const [key, all] of kinds) {
    if (tests.length > 90) break;
    const single = all.filter((o, i) => all.findIndex((q) => q.path === o.path) === i), some = [...new Set([single[0], single[single.length >> 1], single.at(-1)])].slice(0, tests.length < 60 ? 3 : 1);
    for (const o of some) {
      let t = await touch(o);
      if (!t.gone && !t.loads && !t.back && (t.blinks || shapeOf(o).off)) t = await touch(o, { stay: true }); // it switches on and off
      tests.push({ key, all, ...t });
    }
  }

  // ---- which number is the health? ----
  const lowest = L.objects.flatMap((o) => (o.shapes ?? []).filter((s) => !s.trigger).map(floorOf)).reduce((p, q) => (up * q < up * p ? q : p), spawn(L)[1]), pit = lowest - up * 8 * unit;
  const quickly = (t, sign) => [...t.changed].filter(([, c]) => (c.at <= QUICK || t.late) && c.steady && c.by !== null && Math.sign(c.by) === sign);
  const drops = new Map(); // number -> what makes it go down
  for (const t of tests) for (const [k, c] of quickly(t, -1)) if (Number.isInteger(c.from) || HINT.health.test(last(k))) (drops.get(k) ?? drops.set(k, []).get(k)).push({ t, by: c.by });
  const own = (k) => k.startsWith('player') || k.startsWith(`${player.scripts?.[0]?.script}.`);
  const rate = ([k, list]) => 2 * Math.min(3, new Set(list.map((d) => d.t.key)).size) + 2 * HINT.health.test(last(k)) + HINT.lives.test(last(k)) + own(k) - 4 * list.every((d) => d.t.gone);
  let hurts = null;
  // Another level may have shown it already.
  if (known.health && drops.has(known.health)) { const [d] = drops.get(known.health).sort((p, q) => p.t.gone - q.t.gone); hurts = { k: known.health, by: d.by, t: d.t, full: calm.ticks[T].n[known.health], lives: known.lives }; }
  // Something that moves may be gone before the player was hurt often enough, so try more than one.
  const chances = hurts ? [] : [...drops].sort((p, q) => rate(q) - rate(p)).slice(0, 3).flatMap(([k, list]) => { const still = list.filter((d) => !d.t.gone), use = still.length ? still : list; return [...new Set([use[0], use[use.length >> 1], use.at(-1)])].map((d) => [k, d]); });
  const settled = new Set();
  for (const [k, { t, by }] of chances) {
    if (settled.has(k)) continue;
    // Keep touching it until the player dies. Health is used up then, and full again afterwards. Lives stay gone.
    const full = calm.ticks[T].n[k], times = Math.min(t.late ? 45 : 30, Math.ceil(Math.abs(full / by)) * (t.late ? 12 : 4) + 4);
    let m = ready;
    for (let n = 0; n < times; n++) m = m.place(on(t.o)).after([[[], 0.45]]);
    const { ticks } = await m.play([[[], 2]], { watch: numbers, whole: true }), i = ticks.findIndex((q) => q.n?.[k] <= 0 || q.loads > 0), again = i >= 0 && ticks.slice(i + 1).some((q) => q.n?.[k] === full), low = Math.min(...ticks.map((q) => q.n?.[k] ?? Infinity));
    // What went down by one at the moment of dying, and not before?
    const lost = i < 0 ? [] : Object.entries(calm.ticks[T].n).filter(([q, v]) => q !== k && Number.isInteger(v) && ticks.slice(T, i).every((x) => x.n?.[q] === v) && ticks.slice(i).some((x) => x.n?.[q] === v - 1)).map(([q]) => q).sort((p, q) => HINT.lives.test(last(q)) - HINT.lives.test(last(p)));
    const woke = ticks.some((q, n) => n > T && !q.loads && jump3(ticks[n - 1].at, q.at) && Math.hypot(q.at[0] - on(t.o)[0], q.at[1] - on(t.o)[1]) > unit);
    debug(level, 'may be health:', k, 'full', full, 'by', by, 'lowest', low, 'full again', again, 'then lost', lost.join());
    if (again || low <= 0) settled.add(k);
    if (again || low <= 0) { if (again || !hurts) hurts = { k, by, t, full, lives: again ? lost[0] : HINT.lives.test(last(k)) || woke ? k : undefined }; if (again && lost.length) break; } else if (low < full && woke) hurts ??= { k, by, t, full, lives: k }; // every hit costs one, and the player wakes up somewhere else
  }
  if (!hurts) { // nothing in this level hurts, but falling out of it may cost a life
    const { ticks } = await ready.place([spawn(L)[0], pit, spawn(L)[2]]).play([[[], 4]], { watch: numbers }), before = calm.ticks[T].n, after = ticks.at(-1).n ?? {};
    const lost = Object.keys(before).filter((k) => Number.isInteger(before[k]) && after[k] === before[k] - 1 && calm.ticks.at(-1).n[k] === before[k]).sort((p, q) => HINT.lives.test(last(q)) + own(q) - HINT.lives.test(last(p)) - own(p));
    if (lost.length) hurts = { k: lost[0], by: -1, full: before[lost[0]], lives: lost[0], t: { gone: true } };
  }
  // The other levels may have shown more. The same number has to exist here too.
  for (const k of ['health', 'lives', 'score']) if (known[k] && known[k] in calm.ticks[T].n) found[k] = known[k];
  if (hurts) { if (hurts.lives !== hurts.k || !found.health) found.health = hurts.k; if (hurts.lives) found.lives = hurts.lives; }
  const isHealth = (k) => k === hurts?.k || k === hurts?.lives, harm = (t) => [...t.changed].some(([k, c]) => isHealth(k) && c.by < 0 && (c.at <= QUICK || t.late));
  // A coin that lies on spikes does not hurt. The spikes do.
  const reach = (o) => { const [px, py, pz] = on(o), r = info.radius * unit; return { min: [px - r, Math.min(py, py + up * tall), pz - r], max: [px + r, Math.max(py, py + up * tall), pz + r] }; }, meets = (p, q) => (flat ? [0, 1] : [0, 1, 2]).every((i) => p.min[i] < q.max[i] && q.min[i] < p.max[i]);
  const hurt = (t) => harm(t) && !(t.gone && tests.some((q) => q.key !== t.key && !q.gone && harm(q) && meets(reach(t.o), shapeOf(q.o))));

  let usual = null, home, way = null; // the solid things when nothing happens; where the player wakes up after dying; how to die
  async function die(m) {
    for (const how of way ? [way] : [hurts && !hurts.t.gone && 'hurt', 'fall'].filter(Boolean)) {
      // (If every hit costs a life, one hit is enough. The last life would start the whole level again.)
      const q = how === 'fall' ? m.place([spawn(L)[0], pit, spawn(L)[2]]) : (hurts.lives === hurts.k ? m : m.set({ [hurts.k]: Math.min(hurts.full, Math.abs(hurts.by)) })).place(on(hurts.t.o)), { ticks } = await q.play([[[], 3.5]]);
      let i = ticks.findIndex((t) => t.loads);
      if (i >= 0) i += 2; else i = ticks.findIndex((t, n) => n > 1 && jump3(ticks[n - 1].at, t.at));
      if (ticks[i]?.at && ticks.at(-1).scene === calm.last.scene) { way = how; return ticks[i].at; }
    }
    return null;
  }
  const flat2 = (p, q) => Math.hypot(p[0] - q[0], (p[2] ?? 0) - (q[2] ?? 0)) / unit;
  async function wakesAt(o) { // after dying, does the player come back here instead of at the start?
    if (home === undefined) home = await die(ready);
    const woke = home && await die(ready.place(on(o)).after([[[], 0.4]]));
    return !!woke && flat2(woke, home) > 0.5 && flat2(woke, on(o)) < 5;
  }
  // Checkpoints remember it too, so look at those first.
  for (const t of tests) if (t.once && !harm(t)) t.wakes = await wakesAt(t.o);

  // ---- and which one counts what the player collects? ----
  const counts = new Map();
  for (const t of tests) if ((t.gone || (t.once && !t.wakes)) && !t.scene && !hurt(t)) for (const [k] of quickly(t, 1)) if (!isHealth(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
  const plain = new Set(tests.filter((t) => t.gone && !t.scene && !hurt(t)).flatMap((t) => quickly(t, 1).map(([k]) => k))); // what ordinary items raise
  const worth = (k) => 4 * /score|points/i.test(last(k)) + 2 * HINT.score.test(last(k)) + Math.min(1.5, counts.get(k) / 4);
  const score = [...counts.keys()].sort((p, q) => worth(q) - worth(p))[0];
  if (score) found.score = score;

  // ---- what is each kind? ----
  const solids = async (m) => new Map((await m.describe() ?? []).filter((o) => o.shapes?.some((s) => !s.trigger) && !o.player).map((o) => [o.path, JSON.stringify([o.off, o.shapes.map((s) => [s.off, s.min, s.max])])]));
  async function roleOf(t) {
    const s = shapeOf(t.o), wide = Math.max(s.max[0] - s.min[0], s.max[2] - s.min[2]) / unit;
    if (t.scene && !hurt(t)) return 'goal';
    if (hurt(t) || (t.loads && !t.fell)) return wide > 40 || up * topOf(s) < up * lowest ? 'pit' : 'hazard'; // (falling is checked in other ways)
    if (t.gone) {
      usual ??= await solids(ready.after([[[], 1.5]]));
      const now = await solids(ready.place(on(t.o)).after([[[], 1.5]]));
      if ([...usual].some(([p, v]) => p !== t.o.path && !p.startsWith(`${t.o.path}/`) && now.get(p) !== v)) return 'key'; // something opened
      if (quickly(t, 1).some(([k]) => counts.has(k))) return 'score';
      if (hurts?.full > 1) { const heal = await touch(t.o, { seconds: 0.5, set: { [hurts.k]: hurts.full - 1 } }); if (heal.r.last.n?.[hurts.k] > hurts.full - 1) return 'none'; }
      return quickly(t, 1).length || [...t.changed].some(([, c]) => c.to === true && c.at <= QUICK) ? 'key' : t.all.length > 2 ? 'score' : 'none';
    }
    if (t.wakes) return 'checkpoint';
    // It remembers that it was touched, and something is counted. If that is not the score, it probably opens something.
    // (An item may lie so close that the score goes up as well.)
    const raised = t.once ? quickly(t, 1).map(([k]) => k).filter((k) => counts.has(k)) : [];
    if (raised.length) return raised.includes(found.score) && !(plain.size && raised.some((k) => !plain.has(k))) ? 'score' : 'key';
    if (t.rise > Math.max(1.2, jumpHeight * 1.15)) return 'spring';
    if (t.changed.size) { // the next level often opens a moment later
      const long = await touch(t.o, { seconds: LONG });
      if (long.scene && !hurt(long)) return 'goal';
      if (long.loads && !long.fell) return 'hazard';
    }
    if (hurts && !t.late) { // something dangerous may come by now and then
      const long = await touch(t.o, { stay: true }), i = harm(long) ? long.changed.get(hurts.k)?.at ?? -1 : -1;
      if (i >= 0) {
        // Was it this, or something else that came by?
        const every = Math.round(0.2 * tps), m = stayed(ready.place(on(t.o)), on(t.o), Math.floor(i / every)), now = await (i % every > 1 ? m.after([[[], (i % every) / tps]]) : m).describe(), box = reach(t.o);
        const other = now.some((q) => q.path !== t.o.path && !q.player && dangers.has(kindOf(q)) && q.shapes?.some((s) => s.trigger && !s.off && meets(box, s)));
        if (!other) return 'hazard';
      }
    }
    if (await wakesAt(t.o)) return 'checkpoint';
    return null; // nothing that Gremlin understands, so its name may help
  }
  const kindOf = (o) => { for (const [k, all] of kinds) if (all.some((q) => q.path === o.path)) return k; return null; }, dangers = new Set(tests.filter(hurt).map((t) => t.key));
  const votes = new Map([...kinds.keys()].map((k) => [k, []]));
  for (const t of tests) { t.role = await roleOf(t); if (t.role) votes.get(t.key).push(t.role); }
  for (const [key, all] of kinds) {
    const v = votes.get(key), count = (r) => v.filter((x) => x === r).length;
    let role = [...new Set(v)].sort((p, q) => count(q) - count(p))[0];
    if (role === 'hazard' && all[0].scripts) { // some dangers can be beaten by landing on them
      const t = tests.find((q) => q.key === key && q.role === 'hazard'), r = await touch(t.o, { seconds: 0.9, at: [on(t.o)[0], topOf(shapeOf(t.o)) + up * 1.2 * unit, on(t.o)[2]] });
      if (r.gone && !hurt(r) && !r.scene && !r.loads) role = 'enemy';
    }
    if (process.env.GREMLIN_DEBUG === 'kinds') debug(level, key);
    debug(level, role ?? (tests.some((t) => t.key === key) ? '?' : 'not tried'), all.length, 'x', all[0].path);
    if (role) for (const o of all) found.roles[o.path] = role === 'pit' ? 'none' : role;
    const by = tests.find((t) => t.key === key && t.once)?.once;
    if (by && (role === 'score' || role === 'key')) for (const o of all) found.taken[o.path] = by;
    if (role === 'pit') role = 'hazard';
    const o = all[0], owner = above(o), changed = tests.filter((t) => t.key === key).flatMap((t) => [...t.changed.keys()]);
    found.kinds.push({ name: o.scripts ? o.scripts[0].script : owner ? `${owner[0].scripts[0].script}/${owner[1]}` : stem(o.name), role: role ?? null, count: all.length, example: o.path, ...(role ? {} : { changed: [...new Set(changed)].slice(0, 4) }) });
  }
  debug(level, 'health', found.health, 'lives', found.lives, 'score', found.score);
  return found;
}

// The feet of the player at the start.
const spawn = (L) => { const p = L.objects.find((o) => o.player), s = p?.shapes?.[0]; return s ? [(s.min[0] + s.max[0]) / 2, L.down ? s.max[1] : s.min[1], (s.min[2] + s.max[2]) / 2] : p?.at ?? [0, 0, 0]; };
