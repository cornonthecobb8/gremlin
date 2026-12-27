import { Player } from './player.js';
import { beside } from '../nav.js';

// Plays safe: dodges, heals, clears nearby enemies and collects things first.
export class Careful extends Player {
  static label = 'Careful';
  act(state, seen) {
    this.look(state, seen);
    const { p, o } = this;
    if (p.heals && p.hp <= p.maxHp / 2) return 'potion';
    const dodge = this.dodge();
    if (dodge) return dodge;
    // Do not walk back into an attack that is about to land.
    const safe = (a) => {
      const i = ['up', 'right', 'down', 'left'].indexOf(a);
      if (i < 0) return a;
      const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][i];
      return this.inDanger(p.x + dx, p.y + dy) && !this.occupied(p.x + dx, p.y + dy) ? 'wait' : a;
    };
    const fight = this.fight();
    if (fight) return safe(fight);
    const gear = this.nearest(o.things.filter((t) => t.use === 'gear' && this.wants(t)));
    if (gear) return safe(this.walk(gear.x, gear.y));
    const close = this.enemies.filter((e) => (beside(this.f, e.x, e.y)?.dist ?? 99) <= 6);
    const hunt = close.length ? this.hunt(close) : null;
    if (hunt) return safe(hunt);
    const item = this.nearest(o.things.filter((t) => t.role === 'pickup' && this.wants(t)));
    if (item) return safe(this.walk(item.x, item.y));
    const object = this.use(0);
    if (object) return safe(object);
    return safe(this.goalOpen() ? this.walk(o.goal.x, o.goal.y) : this.unblock());
  }
}
