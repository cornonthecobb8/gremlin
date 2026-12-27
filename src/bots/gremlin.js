import { Player } from './player.js';
import { MOVES, STEP, beside } from '../nav.js';

// Tries to break the game. Never heads for the exit on purpose. It switches
// between habits every few seconds: explore odd corners, poke objects over and
// over, repeat anything that paid out, and mash buttons.
export class Gremlin extends Player {
  static label = 'Gremlin';
  constructor(...args) {
    super(...args);
    this.habit = 'explore'; this.until = 0; this.paid = null; this.pokes = new Map();
  }

  act(state, seen) {
    this.look(state, seen);
    const { p, o, rng } = this;
    for (const e of this.game.events(state)) if (e.type === 'score' && e.x !== undefined) this.paid = e;
    if (state.tick >= this.until) {
      this.until = state.tick + 40 + rng.int(80);
      this.habit = rng.pick(['explore', 'explore', 'poke', 'mash', this.paid ? 'repeat' : 'explore']);
    }
    if (p.heals && p.hp <= 3) return 'potion';
    const dodge = this.dodge();
    if (dodge) return dodge;
    // In a game with floors, move on after a while so later floors get tested too.
    if (o.floor !== undefined && state.tick - this.arrived > 450) {
      return this.fight() ?? (this.goalOpen() ? this.walk(o.goal.x, o.goal.y) : this.unblock());
    }
    if (this.habit !== 'mash') { const f = this.fight(); if (f && rng.next() < 0.8) return f; }
    if (this.habit === 'mash') return rng.pick(this.game.actions);
    if (this.habit === 'poke') {
      const objs = o.things.filter((t) => t.role === 'interact')
        .sort((a, b) => (this.pokes.get(a.id) ?? 0) - (this.pokes.get(b.id) ?? 0));
      const spot = objs[0] && beside(this.f, objs[0].x, objs[0].y);
      if (spot?.dist === 0) {
        const a = this.strike(spot.face);
        if (a === 'attack') this.pokes.set(objs[0].id, (this.pokes.get(objs[0].id) ?? 0) + 1);
        return a;
      }
      if (spot) return this.walk(spot.x, spot.y);
    }
    if (this.habit === 'repeat' && this.paid) {
      const { x, y } = this.paid;
      if (this.f.distTo(x, y) > 0) return this.walk(x, y);
      if (p.x === x && p.y === y) return rng.pick(MOVES);
      const spot = beside(this.f, x, y);
      if (spot?.dist === 0) return this.strike(spot.face);
      if (spot) return this.walk(spot.x, spot.y);
    }
    return this.explore();
  }

  // Go wherever it has been least, using the game's real rules, so it will
  // happily walk through a gap in the wall. It stays off the exit.
  explore() {
    const { p, o, rng } = this;
    let best = null;
    for (let d = 0; d < 4; d++) {
      if (!this.game.canMove(this.state, p.x, p.y, d)) continue;
      const x = p.x + STEP[d][0], y = p.y + STEP[d][1];
      const isExit = o.goal && x === o.goal.x && y === o.goal.y;
      const v = (this.visits.get(`${x},${y}`) ?? 0) + rng.next() * 3 + (isExit ? 60 : 0);
      if (!best || v < best.v) best = { d, v };
    }
    return best ? MOVES[best.d] : 'attack';
  }
}
