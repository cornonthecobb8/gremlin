// Shared skills for the bots that are trying to win.
import { flood, beside, hits, MOVES, STEP } from '../nav.js';

// People need time to notice an attack. Bots ignore warnings younger than this.
const REACTION_SECONDS = 0.3;

export class Player {
  constructor(game, rng, policy) {
    Object.assign(this, { game, rng, policy, visits: new Map(), tries: new Map() });
    this.reaction = Math.round(REACTION_SECONDS * game.ticksPerSecond);
  }

  look(state, seen) {
    const o = seen ?? this.game.observe(state), p = o.player;
    this.o = o; this.p = p; this.state = state;
    this.enemies = o.things.filter((t) => t.role === 'enemy');
    if (o.floor !== this.floor) { this.floor = o.floor; this.arrived = state.tick; this.visits.clear(); this.cached = null; }
    const key = `${p.x},${p.y}`;
    this.visits.set(key, (this.visits.get(key) ?? 0) + 1);
    // Walk around items this run has decided not to take.
    const w = this.game.map(state)[0].length;
    this.avoid = new Set(o.things.filter((t) => t.role === 'pickup' && !this.wants(t)).map((t) => t.y * w + t.x));
    // Reuse the last map of distances if nothing that affects walking has changed.
    const same = this.game.version && `${this.game.version(state)}|${p.x},${p.y}|${[...this.avoid]}`;
    if (same && this.cached === same) return;
    this.cached = same;
    this.f = flood(this.game, state, p.x, p.y, this.avoid);
    // If skipping an item would block the only path, walk over it instead.
    if (this.avoid.size && !this.goalOpen()) {
      const open = flood(this.game, state, p.x, p.y);
      if (open.cells() > this.f.cells() + this.avoid.size) this.f = open;
    }
  }

  wants(t) {
    if (t.use === 'key') return true;
    if (t.price && this.p.gold < t.price) return false;
    this.decide(t);
    if (t.choice && this.policy[t.choice]) return this.policy[t.choice] === t.kind;
    return this.policy[t.kind] !== 'skip';
  }

  // Items that appear later in a run get their coin flip when first seen.
  // Either-or choices are made fresh on every floor.
  decide(t) {
    if (this.floor === undefined) return;
    if (t.choice) {
      if (this.chosenOn !== this.floor) {
        this.chosenOn = this.floor;
        const offer = this.o.things.filter((x) => x.choice === t.choice).map((x) => x.kind);
        this.policy[t.choice] = offer.includes(this.prefer) ? this.prefer : this.rng.pick(offer);
      }
    } else this.policy[t.kind] ??= this.rng.next() < 0.5 ? 'take' : 'skip';
  }

  inDanger(x, y) { return this.enemies.some((e) => e.danger && e.danger.age >= this.reaction && hits(e, x, y)); }

  occupied(x, y) { return this.enemies.some((e) => e.x === x && e.y === y); }

  // Step toward the nearest spot outside every visible attack.
  dodge() {
    const { p } = this;
    if (!this.inDanger(p.x, p.y)) return null;
    let best = null;
    for (let y = 0; y < this.f.h; y++) for (let x = 0; x < this.f.w; x++) {
      const d = this.f.distTo(x, y);
      if (d > 0 && d <= 4 && !this.inDanger(x, y) && (!best || d < best.d)) best = { x, y, d };
    }
    if (!best) return null;
    return this.walk(best.x, best.y);
  }

  walk(x, y) {
    const { p } = this;
    const d = this.f.dirTo(x, y);
    if (d < 0) return 'wait';
    const nx = p.x + STEP[d][0], ny = p.y + STEP[d][1];
    if (this.occupied(nx, ny)) return this.strike(d);
    return MOVES[d];
  }

  // Turn to face a direction, then attack.
  strike(d) {
    if (this.p.facing !== d) return MOVES[d];
    return this.p.canAttack ? 'attack' : 'wait';
  }

  // The enemy we could hit right now, if any.
  target() {
    const { p } = this;
    for (const e of this.enemies) for (let d = 0; d < 4; d++) {
      for (let r = 1; r <= p.range; r++) {
        const x = p.x + STEP[d][0] * r, y = p.y + STEP[d][1] * r;
        if (e.x === x && e.y === y) return { e, d, r };
        if (!this.game.canMove(this.state, x - STEP[d][0], y - STEP[d][1], d)) break;
      }
    }
    return null;
  }

  // Attack from where we stand. Turning toward a distant enemy would walk
  // into it, so a bot only shoots when it already faces that way.
  fight() {
    const t = this.target();
    if (!t) return null;
    if (t.r === 1) return this.strike(t.d);
    if (this.p.facing === t.d) return this.p.canAttack ? 'attack' : 'wait';
    return MOVES[t.d];
  }

  nearest(list) {
    let best = null;
    for (const t of list) {
      const d = this.f.distTo(t.x, t.y);
      if (d > 0 && (!best || d < best.d)) best = { t, d };
    }
    return best?.t;
  }

  hunt(list) {
    let best = null;
    for (const e of list) {
      const b = beside(this.f, e.x, e.y);
      if (b && (!best || b.dist < best.dist)) best = { ...b, e };
    }
    if (!best) return null;
    return best.dist === 0 ? this.strike(best.face) : this.walk(best.x, best.y);
  }

  goalOpen() { const g = this.o.goal; return g && this.f.distTo(g.x, g.y) >= 0; }

  // The way out is blocked: look for a key, try levers and other objects, clear
  // enemies, try the objects again, then wander.
  unblock() {
    const key = this.nearest(this.o.things.filter((t) => t.use === 'key'));
    if (key) return this.walk(key.x, key.y);
    return this.use(0) ?? this.hunt(this.enemies) ?? this.use(Infinity) ?? this.wander();
  }

  // Use an object that has been tried at most `max` times, least tried first.
  use(max) {
    const tried = (t) => this.tries.get(t.id) ?? 0;
    const objs = this.o.things.filter((t) => t.role === 'interact' && tried(t) <= max && beside(this.f, t.x, t.y));
    if (!objs.length) return null;
    const least = Math.min(...objs.map(tried));
    return this.hunt(objs.filter((t) => tried(t) === least));
  }

  wander() {
    const { p } = this;
    let best = null;
    for (let d = 0; d < 4; d++) {
      const x = p.x + STEP[d][0], y = p.y + STEP[d][1];
      if (this.f.distTo(x, y) !== 1) continue;
      const v = (this.visits.get(`${x},${y}`) ?? 0) + this.rng.next();
      if (!best || v < best.v) best = { d, v };
    }
    return best ? MOVES[best.d] : 'wait';
  }
}
