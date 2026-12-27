// Plays one round and records what happened.
import { makeRng, hash } from './rng.js';
import { flood, beside, hits } from './nav.js';
import { Careful } from './bots/careful.js';
import { Casual } from './bots/casual.js';
import { Reckless } from './bots/reckless.js';
import { Gremlin } from './bots/gremlin.js';

export const BOTS = { careful: Careful, casual: Casual, reckless: Reckless, gremlin: Gremlin };
// Casual only joins games with whole runs, where a middling player is needed.
export const botsFor = (game) => Object.keys(BOTS).filter((b) => b !== 'casual' || game.floors);

// Each run flips a coin on which items to take, so runs cover both options.
function choosePolicy(things, rng, floors) {
  const policy = {}, groups = {};
  if (floors) return policy; // decided along the way, see Player.decide
  for (const t of things) {
    if (t.role !== 'pickup' || t.use === 'key') continue;
    if (t.choice && things.some((o) => o.choice === t.choice && o.kind !== t.kind)) (groups[t.choice] ??= new Set()).add(t.kind);
    else policy[t.kind] ??= rng.pick(['take', 'skip']);
  }
  for (const [g, kinds] of Object.entries(groups)) policy[g] = rng.pick([...kinds]);
  return policy;
}

const countKinds = (o) => { const n = {}; for (const t of o.things) n[t.kind] = (n[t.kind] ?? 0) + 1; return n; };
const DIR = [[0, -1], [1, 0], [0, 1], [-1, 0]];

// Is there a wall on the straight line between two tiles?
function wallBetween(map, ax, ay, bx, by) {
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
  for (let i = 1; i < n; i++) if (map[Math.round(ay + ((by - ay) * i) / n)]?.[Math.round(ax + ((bx - ax) * i) / n)] === 'wall') return true;
  return false;
}

// `gear` forces the bot to take that item. `dud` also strips its effect on pickup.
// `kit` starts the round with those pieces of gear.
export function playRound(game, { level, bot, index, baseSeed = 1, gear, dud, kit, kitDud }) {
  const seed = hash(`${baseSeed}/${level}/${bot}/${index}`);
  const rng = makeRng(seed ^ 0x5bd1e995);
  const state = game.create({ level, seed });
  for (const k of kit ?? []) game.giveGear(state, k, !!kitDud);
  let start = game.observe(state);
  const policy = choosePolicy(start.things, rng, game.floors);
  if (gear) {
    const t = start.things.find((x) => x.kind === gear);
    if (t?.choice && policy[t.choice]) policy[t.choice] = gear; else policy[gear] = 'take';
  }
  const brain = new BOTS[bot](game, rng, policy);
  let map0 = game.map(state), h = map0.length, w = map0[0].length;
  const r = {
    id: `${level}-${bot}-${index}`, level, bot, index, seed, policy, outcome: 'timeout', ticks: 0, score: 0,
    damage: [], kills: {}, bossesAtEnd: 0, payouts: {}, enemyHurt: {}, enemyHealed: {}, throughWall: [], quiet: 0,
    outside: null, overHp: null, trap: null, blocked: null, exitOpen: null,
    floor: start.floor, shop: {}, badPrices: 0, sealedItems: [], lostKeys: [], exits: [], repeats: {}, badHeal: null, inWall: null, badNumber: null,
  };
  const actions = [];
  let path = [], floorFrom = 0;
  // Pickups nobody has had a way to reach yet.
  const pickups = (o) => new Map(o.things.filter((t) => t.role === 'pickup').map((t) => [t.id, t]));
  let unreached = pickups(start), hadLock = map0.flat().some((c) => c === 'door' || c === 'gate');
  // Check with a plain flood, since the bot's own one avoids items it is skipping.
  const dropReachable = () => {
    const p = game.observe(state).player, f = flood(game, state, p.x, p.y);
    for (const [id, t] of unreached) if (f.distTo(t.x, t.y) >= 0) unreached.delete(id);
  };
  dropReachable();
  // On arriving at a floor: how far is the exit, and can the key be reached without itself?
  const arrive = (o) => {
    if (!game.floors) return;
    const p = o.player, f = flood(game, state, p.x, p.y), keys = o.things.filter((x) => x.use === 'key');
    if (o.goal && f.distTo(o.goal.x, o.goal.y) > 0) r.exits.push(f.distTo(o.goal.x, o.goal.y));
    const other = game.map(state).flat().includes('gate') || o.things.some((x) => x.role === 'interact' && x.opens);
    if (keys.length && !other && keys.every((k) => f.distTo(k.x, k.y) < 0)) r.lostKeys.push({ floor: o.floor, x: keys[0].x, y: keys[0].y, t: state.tick });
    for (const x of o.things) if (x.use === 'gear' && p.gear?.includes(x.kind)) r.repeats[x.kind] = (r.repeats[x.kind] ?? 0) + 1;
  };
  arrive(start);
  // Payouts are counted per floor, against how many of that thing the floor started with.
  let paid = {}, placed = countKinds(start);
  let before = start, quietFrom = 0, lastHope = 0, openSince = -1;

  while (game.status(state) === 'playing' && state.tick < game.maxTicks) {
    // Stuck on one floor for far too long: stop here rather than wait for the end.
    if (game.floors && state.tick - floorFrom > 1500) break;
    const action = brain.act(state, before);
    actions.push(game.actions.indexOf(action));
    if (action === 'attack') {
      const { x, y, facing } = before.player, [dx, dy] = DIR[facing];
      const obj = before.things.find((t) => t.role === 'interact' && t.x === x + dx && t.y === y + dy);
      if (obj && before.player.canAttack) brain.tries.set(obj.id, (brain.tries.get(obj.id) ?? 0) + 1);
    }
    for (const [id, t] of unreached) if (brain.f.distTo(t.x, t.y) >= 0 || beside(brain.f, t.x, t.y)) unreached.delete(id);
    // How long does a way to the exit stay open?
    const exitDist = before.goal ? brain.f.distTo(before.goal.x, before.goal.y) : -1;
    if (exitDist >= 0) {
      if (openSince < 0) openSince = state.tick;
      const open = state.tick - openSince + 1;
      if (!r.exitOpen || open > r.exitOpen.ticks) r.exitOpen = { ticks: open, steps: exitDist, t: openSince };
      lastHope = state.tick;
    } else openSince = -1;
    if (before.things.some((t) => t.use === 'key' && brain.f.distTo(t.x, t.y) >= 0)) lastHope = state.tick;

    try { game.step(state, action); } catch (e) {
      r.outcome = 'crash';
      r.crash = { message: e.message, action, at: (e.stack?.split('\n')[1] ?? '').trim().replace(/\(?file:.*\/(games\/)/, '($1') };
      break;
    }
    const o = game.observe(state), p = o.player, t = state.tick;
    if (o.floor !== before.floor) {
      // Leaving a floor with no locks on it: anything never reachable was walled in.
      if (!hadLock) for (const x of unreached.values()) r.sealedItems.push({ kind: x.kind, floor: before.floor, x: x.x, y: x.y, t: floorFrom });
      start = o; map0 = game.map(state); h = map0.length; w = map0[0].length;
      paid = {}; placed = countKinds(o);
      path = []; floorFrom = t; lastHope = 0; openSince = -1; r.exitOpen = null; r.floor = o.floor;
      unreached = pickups(o); hadLock = map0.flat().some((c) => c === 'door' || c === 'gate');
      dropReachable(); arrive(o);
    }
    path.push(p.y * 1000 + p.x);
    for (const x of o.things) if (x.price) {
      const seen = r.shop[x.kind] ??= { price: x.price, afford: false };
      if (p.gold >= x.price) seen.afford = true;
    }
    if (!r.badNumber) for (const k of ['hp', 'maxHp', 'gold', 'heals']) if (p[k] !== undefined && (!Number.isFinite(p[k]) || (k !== 'hp' && p[k] < 0))) r.badNumber = { what: k, value: String(p[k]), t };
    // Near means a short walk away. An enemy behind a wall does not count.
    let busy = o.things.some((e) => e.role === 'enemy' && (beside(brain.f, e.x, e.y)?.dist ?? 99) <= 6);
    for (const e of o.things) {
      if (e.role !== 'enemy') continue;
      if (!r.inWall && map0[e.y]?.[e.x] !== 'floor' && ['wall', 'void', undefined].includes(map0[e.y]?.[e.x])) r.inWall = { kind: e.kind, x: e.x, y: e.y, t };
      const old = o.floor === before.floor && before.things.find((x) => x.id === e.id);
      if (old && e.hp > old.hp) r.enemyHealed[e.kind] = (r.enemyHealed[e.kind] ?? 0) + e.hp - old.hp;
    }
    for (const e of game.events(state)) {
      busy = true;
      if (gear && e.type === 'pickup' && e.item === gear) { r.gotGear = t; if (dud) game.dropGear(state, gear); }
      // Paying the wrong amount. The price is the one the player saw, not what the game says afterwards.
      const tag = e.type === 'pickup' && before.things.find((x) => x.price && x.kind === e.item && x.x === e.x && x.y === e.y);
      if (tag && !game.events(state).some((x) => x.type === 'score') && before.player.gold - p.gold !== tag.price) {
        r.badPrices++; r.badPrice ??= { item: e.item, price: tag.price, paid: before.player.gold - p.gold, t, gear: [...p.gear] };
      }
      if (e.type === 'damage') {
        r.damage.push({ by: e.by, amount: e.amount, warn: e.warningTicks, t, floor: o.floor });
        // Whoever could have landed this hit was on the far side of a wall, and not just around a corner.
        const from = before.things.filter((x) => x.role === 'enemy' && x.kind === e.by && x.danger && hits(x, p.x, p.y));
        if (from.length && from.every((x) => wallBetween(map0, x.x, x.y, p.x, p.y) && (beside(brain.f, x.x, x.y)?.dist ?? 99) > 2 * (x.danger.radius ?? 4) + 2)) r.throughWall.push({ by: e.by, t });
      } else if (e.type === 'hit') r.enemyHurt[e.target] = (r.enemyHurt[e.target] ?? 0) + e.amount;
      else if (e.type === 'kill') r.kills[e.target] = (r.kills[e.target] ?? 0) + 1;
      else if (e.type === 'score') {
        const pay = paid[e.source] ??= { n: 0, total: 0, t, spots: [], placed: placed[e.source] ?? 0 };
        pay.n++; pay.total += e.amount;
        if (pay.n <= 4) pay.t = t;
        const spot = `${e.x},${e.y}`;
        if (!pay.spots.includes(spot) && pay.spots.length < 3) pay.spots.push(spot);
        const top = r.payouts[e.source];
        if (!top || pay.n - pay.placed > top.n - top.placed) r.payouts[e.source] = pay;
      } else if (e.type === 'lost') r.killedBy = e.by;
    }
    // A healing item that was used up but did not heal.
    if (!r.badHeal && before.player.heals > p.heals && p.hp <= before.player.hp && !game.events(state).some((e) => e.type === 'damage')) r.badHeal = { from: before.player.hp, to: p.hp, max: p.maxHp, t };
    if (busy) { r.quiet = Math.max(r.quiet, t - 1 - quietFrom); quietFrom = t; }
    if (!r.outside && (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h || map0[p.y][p.x] === 'void')) r.outside = { x: p.x, y: p.y, t };
    if (!r.overHp && p.hp > p.maxHp) r.overHp = { hp: p.hp, t };
    before = o;
  }

  if (r.outcome !== 'crash') r.outcome = { won: 'won', lost: 'lost' }[game.status(state)] ?? 'timeout';
  const end = game.observe(state);
  r.ticks = state.tick; r.score = end.score; r.hp = end.player.hp;
  r.quiet = Math.max(r.quiet, state.tick - quietFrom);
  r.bossesAtEnd = end.things.filter((e) => e.boss).length;
  r.gear = end.player.gear;
  r.unreached = [...unreached.values()].map((t) => `${t.kind}@${t.x},${t.y}`);

  // Still alive but out of time: is there anything left that could open a way out?
  if (r.outcome === 'timeout' && !r.outside && end.goal) {
    const f = flood(game, state, end.player.x, end.player.y);
    const canReach = (x) => f.distTo(x.x, x.y) >= 0 || beside(f, x.x, x.y);
    const gates = game.map(state).flat().includes('gate');
    const hope = end.things.some((x) => (x.use === 'key' && canReach(x))
      || (x.role === 'enemy' && gates && canReach(x))
      || (x.role === 'interact' && (gates || !brain.tries.get(x.id)) && canReach(x)));
    if (f.distTo(end.goal.x, end.goal.y) < 0 && !hope) {
      const inRegion = (c) => f.distTo(c % 1000, Math.floor(c / 1000)) >= 0;
      if (f.distTo(start.player.x, start.player.y) >= 0) r.blocked = { cells: f.cells(), t: lastHope || floorFrom, never: !lastHope, floor: end.floor };
      else {
        let i = path.length - 1;
        while (i > 0 && inRegion(path[i - 1])) i--;
        r.trap = { x: path[i] % 1000, y: Math.floor(path[i] / 1000), t: floorFrom + i + 1, cells: f.cells(), floor: end.floor };
      }
    }
  }
  return { record: r, actions, state };
}

// Replays are just seed + actions. Returns one frame per tick between `from` and `to`.
export function replay(game, { level, seed, kit }, actions, from = 0, to = Infinity) {
  const state = game.create({ level, seed }), frames = [];
  for (const k of kit ?? []) game.giveGear(state, k);
  const snap = (action) => {
    if (state.tick < from || state.tick > to) return;
    const o = game.observe(state);
    frames.push({ t: state.tick, action, map: game.map(state), player: o.player, goal: o.goal, things: o.things, events: [...game.events(state)], score: o.score });
  };
  snap('start');
  for (const a of actions) {
    try { game.step(state, game.actions[a]); } catch (e) { snap(game.actions[a]); if (frames.length) frames.at(-1).crash = e.message; break; }
    snap(game.actions[a]);
  }
  return { frames, state };
}
