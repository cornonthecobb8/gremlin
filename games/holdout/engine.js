// Real-time grid game. 10 ticks = 1 second. State is one plain object and
// step(state, action) advances it; all randomness comes from the seed.

export const TICKS_PER_SECOND = 10;
export const ACTIONS = ['wait', 'up', 'right', 'down', 'left', 'attack', 'potion'];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const WEAPONS = ['spear', 'axe', 'crossbow'];
const ITEMS = { k: 'key', '+': 'tonic', $: 'coin', g: 'gem', B: 'boots', M: 'mail', 1: 'spear', 2: 'axe', 3: 'crossbow' };
const FIXTURES = { U: 'urn', T: 'lever', N: 'nest' };
const FOES = { c: 'crab', a: 'archer', h: 'sentry', w: 'sentry', W: 'warden' };
const USES = { key: 'key', tonic: 'heal', coin: 'score', gem: 'score' };
const TILES = { '#': 'wall', ' ': 'void', '.': 'floor', '>': 'goal', D: 'door', G: 'gate', L: 'gate' };

function random(s) {
  s.rng = (s.rng + 0x9e3779b9) | 0;
  let t = s.rng ^ (s.rng >>> 16);
  t = Math.imul(t, 0x21f0aaad);
  t ^= t >>> 15;
  t = Math.imul(t, 0x735a2d97);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

const tile = (s, x, y) => s.grid[y]?.[x] ?? ' ';
const fixtureAt = (s, x, y) => s.fixtures.find((f) => f.x === x && f.y === y);
const foeAt = (s, x, y) => s.foes.find((f) => f.x === x && f.y === y);

export function makeGame({ name, rules, levels }) {
  function addFoe(s, kind, x, y, dir) {
    const hp = rules.foes[kind].hp;
    s.foes.push({ id: s.nextId++, kind, x, y, dir, hp, maxHp: hp, windup: 0, cd: 0, moveCd: 0, mend: 0 });
  }

  function create({ level, seed }) {
    const def = levels[level];
    if (!def) throw new Error(`Unknown level "${level}"`);
    const s = {
      level, rng: seed | 0, tick: 0, status: 'playing', events: [], score: 0, nextId: 1, open: 0,
      grid: def.map.map((row) => [...row]), items: [], fixtures: [], foes: [], goal: null,
      player: { x: 0, y: 0, hp: rules.hp, maxHp: rules.hp, facing: 1, moveCd: 0, atkCd: 0, keys: 0, tonics: 0, boots: false, mail: false, weapon: 'dagger' },
    };
    s.grid.forEach((row, y) => row.forEach((c, x) => {
      if (c === '>') { s.goal = { x, y }; return; }
      if (TILES[c]) return;
      if (c === '@') Object.assign(s.player, { x, y });
      else if (ITEMS[c]) s.items.push({ id: s.nextId++, kind: ITEMS[c], x, y });
      else if (FIXTURES[c]) s.fixtures.push({ id: s.nextId++, kind: FIXTURES[c], x, y, timer: 0, made: 0 });
      else if (FOES[c]) addFoe(s, FOES[c], x, y, c === 'w' ? 2 : 1);
      else throw new Error(`Unknown symbol "${c}" in level ${level}`);
      row[x] = '.';
    }));
    return s;
  }

  function canMove(s, x, y, dir) {
    const nx = x + DIRS[dir][0], ny = y + DIRS[dir][1];
    const t = tile(s, nx, ny);
    if (t === '#' || t === ' ') return false;
    if (t === 'D') return s.player.keys > 0;
    if (t === 'G') return s.foes.length === 0;
    if (t === 'L') return s.open > 0;
    return !fixtureAt(s, nx, ny);
  }

  function addScore(s, amount, source, x, y) {
    s.score += amount;
    s.events.push({ type: 'score', amount, source, x, y });
  }

  function arrive(s) {
    const p = s.player;
    if (tile(s, p.x, p.y) === 'D') {
      s.grid[p.y][p.x] = '.';
      p.keys--;
      s.events.push({ type: 'open', what: 'door' });
    }
    const it = s.items.find((o) => o.x === p.x && o.y === p.y);
    if (it) {
      s.items = s.items.filter((o) => o !== it);
      s.events.push({ type: 'pickup', item: it.kind, x: p.x, y: p.y });
      if (it.kind === 'key') p.keys++;
      else if (it.kind === 'tonic') p.tonics++;
      else if (it.kind === 'boots' || it.kind === 'mail') p[it.kind] = true;
      else if (WEAPONS.includes(it.kind)) {
        p.weapon = it.kind;
        s.items = s.items.filter((o) => !WEAPONS.includes(o.kind));
      } else addScore(s, rules.points[it.kind], it.kind, p.x, p.y);
    }
    if (tile(s, p.x, p.y) === '>') { s.status = 'won'; s.events.push({ type: 'won' }); }
  }

  function attack(s) {
    const p = s.player, w = rules.weapons[p.weapon];
    p.atkCd = w.cooldown;
    for (let r = 1; r <= w.range; r++) {
      const x = p.x + DIRS[p.facing][0] * r, y = p.y + DIRS[p.facing][1] * r;
      if ('# DGL'.includes(tile(s, x, y))) return;
      const f = fixtureAt(s, x, y);
      if (f?.kind === 'urn') {
        s.fixtures = s.fixtures.filter((o) => o !== f);
        s.events.push({ type: 'open', what: 'urn' });
        addScore(s, rules.points.urn, 'urn', x, y);
      } else if (f?.kind === 'lever' && s.open === 0) {
        s.open = levels[s.level].hold;
        s.events.push({ type: 'open', what: 'gate' });
      }
      if (f) return;
      const e = foeAt(s, x, y);
      if (e) {
        e.hp -= w.damage;
        s.events.push({ type: 'hit', target: e.kind, amount: w.damage });
        if (e.hp <= 0) {
          s.foes = s.foes.filter((o) => o !== e);
          s.events.push({ type: 'kill', target: e.kind });
          addScore(s, rules.points[e.kind], e.kind, x, y);
        }
        return;
      }
    }
  }

  // Direction from a foe to a player standing in its line of fire, or -1.
  function lineTo(s, e, p, range) {
    if ((e.x !== p.x) === (e.y !== p.y)) return -1;
    const dir = e.x === p.x ? (p.y < e.y ? 0 : 2) : (p.x > e.x ? 1 : 3);
    for (let r = 1; r <= range; r++) {
      const x = e.x + DIRS[dir][0] * r, y = e.y + DIRS[dir][1] * r;
      if (x === p.x && y === p.y) return dir;
      if (rules.stops.includes(tile(s, x, y))) return -1;
    }
    return -1;
  }

  const apart = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const steps = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  function inReach(s, e, p) {
    const r = rules.foes[e.kind];
    if (e.kind === 'archer') return lineTo(s, e, p, r.radius) >= 0;
    if (e.kind !== 'warden') return steps(e, p) <= r.radius;
    if (apart(e, p) <= 1) return true;
    if (apart(e, p) > r.radius) return false;
    for (let y = e.y - 1; y <= e.y + 1; y++) {
      for (let x = e.x - 1; x <= e.x + 1; x++) if (tile(s, x, y) !== '#' && apart({ x, y }, p) <= 1) return true;
    }
    return false;
  }

  function strike(s, e, r) {
    const p = s.player;
    e.cd = r.cooldown;
    s.events.push({ type: 'swing', by: e.kind });
    if (!inReach(s, e, p)) return;
    if (e.kind === 'archer' && lineTo(s, e, p, r.radius) !== e.dir) return;
    const amount = Math.max(1, r.damage - (p.mail ? rules.mailBlocks : 0));
    p.hp -= amount;
    s.events.push({ type: 'damage', by: e.kind, amount, warningTicks: r.windup });
    if (p.hp <= 0 && s.status === 'playing') { s.status = 'lost'; s.events.push({ type: 'lost', by: e.kind }); }
  }

  const free = (s, x, y) => tile(s, x, y) === '.' && !fixtureAt(s, x, y) && !foeAt(s, x, y) && !(s.player.x === x && s.player.y === y);

  function walk(s, e, dir) {
    const x = e.x + DIRS[dir][0], y = e.y + DIRS[dir][1];
    if (!free(s, x, y)) return false;
    e.x = x; e.y = y;
    return true;
  }

  function towards(s, e, p) {
    const dx = p.x - e.x, dy = p.y - e.y;
    const across = Math.abs(dx) > Math.abs(dy) || (Math.abs(dx) === Math.abs(dy) && random(s) < 0.5);
    return across ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
  }

  function foeTurn(s, e) {
    const p = s.player, r = rules.foes[e.kind];
    if (e.cd > 0) e.cd--;
    if (e.moveCd > 0) e.moveCd--;
    if (r.mendEvery && e.hp < e.maxHp && ++e.mend >= r.mendEvery) { e.mend = 0; e.hp++; }
    if (e.windup > 0) {
      if (--e.windup === 0) strike(s, e, r);
      return;
    }
    if (e.cd === 0 && inReach(s, e, p)) {
      e.windup = r.windup;
      if (e.kind === 'archer') e.dir = lineTo(s, e, p, r.radius);
      s.events.push({ type: 'telegraph', by: e.kind });
      return;
    }
    if (e.moveCd > 0) return;
    if (e.kind === 'sentry') {
      e.moveCd = r.moveEvery;
      if (!walk(s, e, e.dir)) e.dir = (e.dir + 2) % 4;
      return;
    }
    const d = steps(e, p);
    if (d > r.sight || d <= 1) return;
    e.moveCd = r.moveEvery;
    let dir = random(s) < 0.2 ? Math.floor(random(s) * 4) : towards(s, e, p);
    if (e.kind === 'archer' && d < 3) dir = (dir + 2) % 4;
    walk(s, e, dir);
  }

  function nestTurn(s, n) {
    const r = rules.nest;
    if (n.made >= r.brood || s.foes.filter((e) => e.kind === 'crab').length >= r.atOnce) return;
    if (++n.timer < r.every) return;
    const spots = DIRS.map(([dx, dy]) => [n.x + dx, n.y + dy]).filter(([x, y]) => free(s, x, y));
    if (!spots.length) return;
    const [x, y] = spots[Math.floor(random(s) * spots.length)];
    n.timer = 0;
    n.made++;
    addFoe(s, 'crab', x, y, 1);
    s.events.push({ type: 'spawn', what: 'crab' });
  }

  function step(s, action) {
    s.events = [];
    if (s.status !== 'playing') return s;
    s.tick++;
    const p = s.player;
    if (p.moveCd > 0) p.moveCd--;
    if (p.atkCd > 0) p.atkCd--;
    if (s.open > 0) s.open--;
    const dir = ['up', 'right', 'down', 'left'].indexOf(action);
    if (dir >= 0 && p.moveCd === 0) {
      p.facing = dir;
      const x = p.x + DIRS[dir][0], y = p.y + DIRS[dir][1];
      if (canMove(s, p.x, p.y, dir) && !foeAt(s, x, y)) {
        p.x = x; p.y = y;
        p.moveCd = p.boots ? rules.pace.boots : rules.pace.normal;
        arrive(s);
      }
    } else if (action === 'attack' && p.atkCd === 0) attack(s);
    else if (action === 'potion' && p.tonics > 0 && p.hp < rules.tonic.upTo) {
      const before = p.hp;
      p.tonics--;
      p.hp = Math.min(rules.tonic.upTo, p.hp + rules.tonic.heals);
      s.events.push({ type: 'heal', amount: p.hp - before });
    }
    if (s.status !== 'playing') return s;
    for (const e of [...s.foes]) foeTurn(s, e);
    for (const f of s.fixtures) if (f.kind === 'nest') nestTurn(s, f);
    return s;
  }

  function observe(s) {
    const p = s.player;
    const usable = (f) => f.kind === 'urn' || (f.kind === 'lever' && s.open === 0);
    const things = [
      ...s.items.map((o) => ({ id: o.id, kind: o.kind, role: 'pickup', use: USES[o.kind] ?? 'gear', choice: WEAPONS.includes(o.kind) ? 'weapon' : undefined, x: o.x, y: o.y })),
      ...s.fixtures.map((f) => ({ id: f.id, kind: f.kind, role: usable(f) ? 'interact' : 'scenery', x: f.x, y: f.y })),
      ...s.foes.map((e) => {
        const r = rules.foes[e.kind];
        return {
          id: e.id, kind: e.kind, role: 'enemy', x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, boss: e.kind === 'warden',
          danger: e.windup > 0 ? { age: r.windup - e.windup, inTicks: e.windup, radius: r.radius, shape: e.kind === 'warden' ? 'square' : 'diamond' } : undefined,
        };
      }),
    ];
    return {
      player: {
        x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, facing: p.facing, canAttack: p.atkCd === 0, canMove: p.moveCd === 0,
        heals: p.tonics, range: rules.weapons[p.weapon].range,
        gear: [p.weapon, ...(p.boots ? ['boots'] : []), ...(p.mail ? ['mail'] : [])],
      },
      goal: s.goal, score: s.score, things,
    };
  }

  function dropGear(s, kind) {
    if (kind === 'boots' || kind === 'mail') s.player[kind] = false;
    else if (s.player.weapon === kind) s.player.weapon = 'dagger';
  }

  return {
    name, ticksPerSecond: TICKS_PER_SECOND, maxTicks: 900, actions: ACTIONS,
    levels: Object.keys(levels), levelNames: Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, v.name])),
    create, step, observe, canMove, dropGear,
    map: (s) => s.grid.map((row) => row.map((c) => TILES[c])),
    status: (s) => s.status, events: (s) => s.events,
  };
}
