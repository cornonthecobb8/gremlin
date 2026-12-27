// A small real-time dungeon on a grid. 10 ticks = 1 second.
// The whole game is one plain object (state) plus step(state, action), so it
// runs without graphics and the same seed + actions always give the same result.

export const TICKS_PER_SECOND = 10;
export const ACTIONS = ['wait', 'up', 'right', 'down', 'left', 'attack', 'potion'];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const PICKUPS = { k: 'key', '+': 'potion', $: 'coin', S: 'shield', 1: 'sword', 2: 'hammer', 3: 'bow' };
const WEAPONS = ['sword', 'hammer', 'bow'];

// Small seeded random generator. Its state lives in the game state.
function rand(s) {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function makeDungeon({ name, rules, levels }) {
  function create({ level, seed }) {
    const def = levels[level];
    if (!def) throw new Error(`No level "${level}". Levels: ${Object.keys(levels).join(', ')}`);
    const s = {
      level, rng: seed | 0, tick: 0, status: 'playing', events: [], score: 0,
      grid: def.map.map((row) => [...row]), things: [], enemies: [], goal: null,
      player: { x: 0, y: 0, hp: 6, maxHp: 6, facing: 1, moveCd: 0, atkCd: 0, keys: 0, potions: 0, shield: false, weapon: 'dagger' },
    };
    let id = 1;
    s.grid.forEach((row, y) => row.forEach((c, x) => {
      const clear = () => { row[x] = '.'; };
      if (c === '@') { s.player.x = x; s.player.y = y; clear(); }
      else if (c === '>') s.goal = { x, y };
      else if (PICKUPS[c]) { s.things.push({ id: id++, kind: PICKUPS[c], x, y }); clear(); }
      else if (c === 'C') { s.things.push({ id: id++, kind: 'chest', x, y, loot: ['coins'] }); clear(); }
      else if (c === 'P') { s.things.push({ id: id++, kind: 'plate', x, y, used: false }); clear(); }
      else if (c === 's' || c === 'o') {
        const r = c === 's' ? rules.slime : rules.ogre;
        s.enemies.push({ id: id++, kind: c === 's' ? 'slime' : 'ogre', x, y, hp: r.hp, maxHp: r.hp, windup: 0, cd: 0, moveCd: 0 });
        clear();
      }
    }));
    return s;
  }

  function canMove(s, x, y, dir) {
    const nx = x + DIRS[dir][0], ny = y + DIRS[dir][1];
    const t = s.grid[ny]?.[nx];
    if (t === '#') return false;
    if (t === 'D') return s.player.keys > 0;
    if (t === 'G') return s.enemies.length === 0;
    if (t === 'v') return dir === 2;
    return !s.things.some((o) => o.kind === 'chest' && o.x === nx && o.y === ny);
  }

  const score = (s, amount, source, x, y) => {
    s.score += amount;
    s.events.push({ type: 'score', amount, source, x, y });
  };

  function enter(s) {
    const p = s.player;
    if (s.grid[p.y]?.[p.x] === 'D') { s.grid[p.y][p.x] = '.'; p.keys--; s.events.push({ type: 'open', what: 'door' }); }
    const plate = s.things.find((o) => o.kind === 'plate' && o.x === p.x && o.y === p.y);
    if (plate && !(rules.plateOnce && plate.used)) { plate.used = true; score(s, 10, 'plate', p.x, p.y); }
    const i = s.things.findIndex((o) => o.x === p.x && o.y === p.y && o.kind !== 'plate' && o.kind !== 'chest');
    if (i >= 0) {
      const [it] = s.things.splice(i, 1);
      s.events.push({ type: 'pickup', item: it.kind, x: p.x, y: p.y });
      if (it.kind === 'key') p.keys++;
      else if (it.kind === 'potion') p.potions++;
      else if (it.kind === 'coin') score(s, 5, 'coin', p.x, p.y);
      else if (it.kind === 'shield') p.shield = true;
      else { p.weapon = it.kind; s.things = s.things.filter((o) => !WEAPONS.includes(o.kind)); }
    }
    if (s.goal && p.x === s.goal.x && p.y === s.goal.y) { s.status = 'won'; s.events.push({ type: 'won' }); }
  }

  function attack(s) {
    const p = s.player, w = rules.weapons[p.weapon];
    p.atkCd = w.cooldown;
    let [x, y] = [p.x, p.y];
    for (let r = 0; r < w.range; r++) {
      x += DIRS[p.facing][0]; y += DIRS[p.facing][1];
      const t = s.grid[y]?.[x];
      if (t === '#' || t === undefined) return;
      const chest = s.things.find((o) => o.kind === 'chest' && o.x === x && o.y === y);
      if (chest) {
        if (rules.emptyChestCheck && !chest.loot.length) return;
        const loot = chest.loot.shift();
        s.events.push({ type: 'open', what: 'chest' });
        score(s, loot.length * 3, 'chest', x, y);
        return;
      }
      const e = s.enemies.find((o) => o.x === x && o.y === y);
      if (e) {
        e.hp -= w.damage;
        s.events.push({ type: 'hit', target: e.kind, amount: w.damage });
        if (e.hp <= 0) {
          s.enemies.splice(s.enemies.indexOf(e), 1);
          s.events.push({ type: 'kill', target: e.kind });
        }
        return;
      }
    }
  }

  // Is there a wall on the straight line between two tiles?
  function wallBetween(s, ax, ay, bx, by) {
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let i = 1; i < n; i++) if (s.grid[Math.round(ay + ((by - ay) * i) / n)]?.[Math.round(ax + ((bx - ax) * i) / n)] === '#') return true;
    return false;
  }

  const inReach = (s, e, x, y) => {
    const dx = Math.abs(e.x - x), dy = Math.abs(e.y - y);
    return e.kind === 'ogre' ? Math.max(dx, dy) <= 2 && !wallBetween(s, e.x, e.y, x, y) : dx + dy <= 1;
  };

  function enemyTurn(s, e) {
    const p = s.player, r = e.kind === 'ogre' ? rules.ogre : rules.slime;
    if (e.cd > 0) e.cd--;
    if (e.moveCd > 0) e.moveCd--;
    if (e.windup > 0) {
      if (--e.windup > 0) return;
      e.cd = r.cooldown;
      s.events.push({ type: 'swing', by: e.kind });
      if (inReach(s, e, p.x, p.y)) {
        const amount = Math.max(1, r.damage - (p.shield ? rules.shieldBlocks : 0));
        p.hp -= amount;
        s.events.push({ type: 'damage', by: e.kind, amount, warningTicks: r.windup });
        if (p.hp <= 0 && s.status === 'playing') { s.status = 'lost'; s.events.push({ type: 'lost', by: e.kind }); }
      }
      return;
    }
    const dist = Math.abs(e.x - p.x) + Math.abs(e.y - p.y);
    if (e.cd === 0 && inReach(s, e, p.x, p.y)) {
      e.windup = r.windup;
      s.events.push({ type: 'telegraph', by: e.kind });
      return;
    }
    if (e.moveCd > 0 || dist > r.sight || dist <= 1) return;
    e.moveCd = r.moveEvery;
    let dir;
    if (rand(s) < 0.25) dir = Math.floor(rand(s) * 4);
    else {
      const dx = p.x - e.x, dy = p.y - e.y;
      const horiz = Math.abs(dx) > Math.abs(dy) || (Math.abs(dx) === Math.abs(dy) && rand(s) < 0.5);
      dir = horiz ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    }
    const nx = e.x + DIRS[dir][0], ny = e.y + DIRS[dir][1];
    if (s.grid[ny]?.[nx] !== '.' || (nx === p.x && ny === p.y)) return;
    if (s.enemies.some((o) => o.x === nx && o.y === ny) || s.things.some((o) => o.kind === 'chest' && o.x === nx && o.y === ny)) return;
    e.x = nx; e.y = ny;
  }

  function step(s, action) {
    s.events = [];
    if (s.status !== 'playing') return s;
    s.tick++;
    const p = s.player;
    if (p.moveCd > 0) p.moveCd--;
    if (p.atkCd > 0) p.atkCd--;
    const dir = ['up', 'right', 'down', 'left'].indexOf(action);
    if (dir >= 0 && p.moveCd === 0) {
      p.facing = dir;
      const nx = p.x + DIRS[dir][0], ny = p.y + DIRS[dir][1];
      if (canMove(s, p.x, p.y, dir) && !s.enemies.some((e) => e.x === nx && e.y === ny)) {
        p.x = nx; p.y = ny; p.moveCd = 2;
        enter(s);
      }
    } else if (action === 'attack' && p.atkCd === 0) attack(s);
    else if (action === 'potion' && p.potions > 0 && p.hp < p.maxHp) {
      p.potions--; p.hp = Math.min(p.maxHp, p.hp + 3);
      s.events.push({ type: 'heal', amount: 3 });
    }
    if (s.status === 'playing') for (const e of [...s.enemies]) enemyTurn(s, e);
    return s;
  }

  // What a player could see, in the shape Gremlin expects (docs/ADAPTER.md).
  function observe(s) {
    const p = s.player;
    const things = s.things.map((o) => ({
      id: o.id, kind: o.kind, x: o.x, y: o.y,
      role: o.kind === 'chest' ? 'interact' : o.kind === 'plate' ? 'scenery' : 'pickup',
      use: { key: 'key', potion: 'heal', coin: 'score', shield: 'gear', sword: 'gear', hammer: 'gear', bow: 'gear' }[o.kind],
      choice: WEAPONS.includes(o.kind) ? 'weapon' : undefined,
    }));
    for (const e of s.enemies) {
      const r = e.kind === 'ogre' ? rules.ogre : rules.slime;
      things.push({
        id: e.id, kind: e.kind, x: e.x, y: e.y, role: 'enemy', hp: e.hp, maxHp: e.maxHp, boss: e.kind === 'ogre',
        danger: e.windup > 0 ? { age: r.windup - e.windup, inTicks: e.windup, radius: e.kind === 'ogre' ? 2 : 1, shape: e.kind === 'ogre' ? 'square' : 'diamond' } : undefined,
      });
    }
    return {
      player: { x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, facing: p.facing, canAttack: p.atkCd === 0, canMove: p.moveCd === 0, heals: p.potions, range: rules.weapons[p.weapon].range, gear: [p.weapon, ...(p.shield ? ['shield'] : [])] },
      goal: s.goal, score: s.score, things,
    };
  }

  // Take away what a piece of gear gives the player (used for the dud test).
  function dropGear(s, kind) {
    if (kind === 'shield') s.player.shield = false;
    else if (s.player.weapon === kind) s.player.weapon = 'dagger';
  }

  // Static picture of the level: 'wall', 'floor', 'void', or a named tile.
  function map(s) {
    const names = { '#': 'wall', ' ': 'void', '.': 'floor', '>': 'goal', D: 'door', G: 'gate', v: 'ledge' };
    return s.grid.map((row) => row.map((c) => names[c]));
  }

  return {
    name, ticksPerSecond: TICKS_PER_SECOND, maxTicks: 900, actions: ACTIONS,
    levels: Object.keys(levels), levelNames: Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, v.name])),
    create, step, observe, map, canMove, dropGear, status: (s) => s.status, events: (s) => s.events,
  };
}
