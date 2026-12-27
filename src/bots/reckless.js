import { Player } from './player.js';

// Runs for the exit. Only fights what is in the way, and rarely dodges.
export class Reckless extends Player {
  static label = 'Reckless';
  act(state, seen) {
    this.look(state, seen);
    const { p, o } = this;
    if (p.heals && p.hp <= 2) return 'potion';
    // Grab gear only if it is close by.
    const gear = this.nearest(o.things.filter((t) => t.use === 'gear' && this.wants(t)));
    if (gear && this.f.distTo(gear.x, gear.y) <= 6) return this.walk(gear.x, gear.y);
    if (this.goalOpen()) return this.walk(o.goal.x, o.goal.y);
    return this.fight() ?? this.unblock();
  }
}
