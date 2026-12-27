import { Careful } from './careful.js';
import { hits } from '../nav.js';

// An ordinary player: the same plan as Careful, but slower to react, and it
// misses about one attack in four completely. Used for games with whole runs.
export class Casual extends Careful {
  static label = 'Casual';
  constructor(...args) {
    super(...args);
    this.reaction = Math.round(0.4 * this.game.ticksPerSecond);
    this.noticed = new Map();
  }

  notices(e) {
    const key = `${e.id}@${this.state.tick - e.danger.age}`;
    if (!this.noticed.has(key)) this.noticed.set(key, this.rng.next() < 0.75);
    return this.noticed.get(key);
  }

  inDanger(x, y) {
    return this.enemies.some((e) => e.danger && e.danger.age >= this.reaction && this.notices(e) && hits(e, x, y));
  }
}
