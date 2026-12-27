// A small roguelike: five random floors, a shop, relics that stack, and a boss.
// 10 ticks = 1 second. One plain state object; all randomness comes from the seed.

export const ACTIONS = ['wait', 'up', 'right', 'down', 'left', 'attack', 'potion'];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const W = 31, H = 17, CELL_W = 10, CELL_H = 8;
const NAMES = { '#': 'wall', '.': 'floor', '>': 'goal', D: 'door', G: 'gate', C: 'chest' };

function rand(s) {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (s, n) => Math.floor(rand(s) * n);
function shuffle(s, list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = int(s, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function makeRoguelike({ name, rules }) {
  const RELICS = Object.keys(rules.relics);
  const owns = (s, relic) => s.player.relics.includes(relic);
  const has = (s, relic) => owns(s, relic) && !s.player.duds.includes(relic);

  // ---------- floor generation: six rooms on a 3x2 layout, joined by corridors ----------

  function buildFloor(s) {
    const p = s.player, last = s.floor === rules.floors;
    s.grid = Array.from({ length: H }, () => Array(W).fill('#'));
    s.items = []; s.enemies = []; s.version++;
    p.keys = 0;
    if (last) return bossFloor(s);

    const rooms = [];
    for (let i = 0; i < 6; i++) {
      const w = 5 + int(s, 3), h = 4 + int(s, 2);
      const x = (i % 3) * CELL_W + 2 + int(s, 8 - w), y = Math.floor(i / 3) * CELL_H + 2 + int(s, 6 - h);
      rooms.push({ i, x, y, w, h, cx: x + (w >> 1), cy: y + (h >> 1), links: [] });
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) s.grid[yy][xx] = '.';
    }
    // Join every room into one tree.
    const near = (a, b) => (Math.abs((a % 3) - (b % 3)) + Math.abs(Math.floor(a / 3) - Math.floor(b / 3))) === 1;
    const joined = [int(s, 6)];
    while (joined.length < 6) {
      const options = [];
      for (const a of joined) for (let b = 0; b < 6; b++) if (!joined.includes(b) && near(a, b)) options.push([a, b]);
      const [a, b] = options[int(s, options.length)];
      link(s, rooms[a], rooms[b]);
      joined.push(b);
    }
    // Start and exit are the two rooms farthest apart.
    const far = (from) => {
      const d = Array(6).fill(-1), q = [from]; d[from] = 0;
      for (const r of q) for (const n of rooms[r].links) if (d[n] < 0) { d[n] = d[r] + 1; q.push(n); }
      return d.indexOf(Math.max(...d));
    };
    const a = far(0), b = far(a);
    const [start, exit] = rand(s) < 0.5 ? [rooms[a], rooms[b]] : [rooms[b], rooms[a]];
    const others = shuffle(s, rooms.filter((r) => r !== start && r !== exit));

    p.x = start.cx; p.y = start.cy;
    s.grid[exit.cy][exit.cx] = '>';
    s.goal = { x: exit.cx, y: exit.cy };

    // A side room may be a locked treasury. Its key is in one of the other rooms.
    const vault = rand(s) < rules.vaultChance ? others.find((r) => r.links.length === 1) : null;
    if (vault) {
      const door = corridorMouth(s, vault, rooms[vault.links[0]]);
      s.grid[door.y][door.x] = 'D';
      const spots = others.filter((r) => r !== vault);
      put(s, 'key', spots[int(s, spots.length)]);
      for (let i = 0; i < 3; i++) put(s, 'coin', vault);
      put(s, 'potion', vault);
    }
    const shop = rules.shopFloors.includes(s.floor) ? others.find((r) => r !== vault) : null;
    if (shop) for (const [kind, price] of Object.entries(rules.prices)) put(s, kind, shop, price);

    // One relic of three, next to where you start.
    const offer = shuffle(s, RELICS.filter((r) => !owns(s, r))).slice(0, 3);
    offer.forEach((kind, i) => s.items.push({ id: s.nextId++, kind, x: start.cx - 1 + i, y: start.y, relic: true }));

    const halls = [exit, ...others.filter((r) => r !== vault && r !== shop)];
    const chestRoom = halls[int(s, halls.length)], c = freeSpot(s, chestRoom, true);
    if (c) s.grid[c.y][c.x] = 'C';
    for (let i = 0; i < 2; i++) put(s, 'coin', halls[int(s, halls.length)]);
    if (rand(s) < rules.potionChance) put(s, 'potion', halls[int(s, halls.length)]);

    const kinds = rules.spawns[s.floor];
    for (let i = 0; i < kinds.length; i++) spawn(s, kinds[i], freeSpot(s, halls[i % halls.length]));
  }

  function bossFloor(s) {
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < 22; x++) s.grid[y][x] = '.';
    for (const [x, y] of [[8, 5], [8, 11], [16, 5], [16, 11]]) s.grid[y][x] = '#';
    for (let x = 22; x < 28; x++) s.grid[8][x] = '.';
    s.grid[8][22] = 'G'; s.grid[8][27] = '>';
    s.goal = { x: 27, y: 8 };
    s.player.x = 3; s.player.y = 8;
    s.items.push({ id: s.nextId++, kind: 'potion', x: 3, y: 3 });
    spawn(s, 'warlock', { x: 15, y: 8 });
  }

  // An L- or Z-shaped corridor that turns on the line between two layout cells.
  function link(s, a, b) {
    a.links.push(b.i); b.links.push(a.i);
    for (const { x, y } of corridor(a, b)) if (s.grid[y][x] === '#') s.grid[y][x] = '.';
  }
  function corridor(a, b) {
    const cells = [], line = (x0, y0, x1, y1) => {
      const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
      for (let x = x0, y = y0; ; x += dx, y += dy) { cells.push({ x, y }); if (x === x1 && y === y1) break; }
    };
    if (Math.floor(a.i / 3) === Math.floor(b.i / 3)) {
      const mid = Math.max(a.i % 3, b.i % 3) * CELL_W;
      line(a.cx, a.cy, mid, a.cy); line(mid, a.cy, mid, b.cy); line(mid, b.cy, b.cx, b.cy);
    } else {
      line(a.cx, a.cy, a.cx, CELL_H); line(a.cx, CELL_H, b.cx, CELL_H); line(b.cx, CELL_H, b.cx, b.cy);
    }
    return cells;
  }
  const inside = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
  const corridorMouth = (s, room, other) => corridor(room, other).find((c) => !inside(room, c.x, c.y));

  // A random empty tile in a room. `clear` keeps off the walkways, for solid things.
  function freeSpot(s, r, clear) {
    const spots = [];
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      if (s.grid[y][x] !== '.' || (clear && (x === r.cx || y === r.cy))) continue;
      if (s.items.some((o) => o.x === x && o.y === y) || s.enemies.some((o) => o.x === x && o.y === y) || (s.player.x === x && s.player.y === y)) continue;
      spots.push({ x, y });
    }
    return spots.length ? spots[int(s, spots.length)] : null;
  }
  function put(s, kind, room, price) {
    const c = freeSpot(s, room);
    if (c) s.items.push({ id: s.nextId++, kind, ...c, price });
  }
  function spawn(s, kind, c) {
    if (!c) return;
    const hp = rules.enemies[kind].hp + (kind === 'warlock' ? 0 : Math.floor((s.floor - 1) * rules.hpPerFloor));
    s.enemies.push({ id: s.nextId++, kind, x: c.x, y: c.y, hp, maxHp: hp, windup: 0, cd: 0, moveCd: int(s, 4), cells: null, move: '', timer: 0 });
  }

  function create({ seed }) {
    const s = {
      rng: seed | 0, tick: 0, floor: 1, status: 'playing', events: [], score: 0, nextId: 1, version: 0, goal: null, grid: null, items: [], enemies: [],
      player: { x: 0, y: 0, hp: rules.player.hp, maxHp: rules.player.hp, facing: 1, moveCd: 0, atkCd: 0, keys: 0, potions: 1, gold: 0, relics: [], duds: [], kills: 0, swings: 0 },
    };
    buildFloor(s);
    return s;
  }

  // ---------- rules ----------

  function canMove(s, x, y, dir) {
    const t = s.grid[y + DIRS[dir][1]]?.[x + DIRS[dir][0]];
    if (t === '.' || t === '>') return true;
    if (t === 'D') return s.player.keys > 0;
    if (t === 'G') return s.enemies.length === 0;
    return false;
  }
  const enemyAt = (s, x, y) => s.enemies.find((e) => e.x === x && e.y === y);

  function gain(s, gold, source, x, y) {
    const amount = Math.round(gold * (has(s, 'purse') ? rules.relics.purse.gold : 1));
    s.player.gold += amount; s.score += amount;
    s.events.push({ type: 'score', amount, source, x, y });
  }

  // A dud is a relic that does nothing. Gremlin uses duds to measure what the real one does.
  function addRelic(s, kind, dud) {
    const p = s.player;
    p.relics.push(kind);
    if (dud) { p.duds.push(kind); return; }
    if (kind === 'heart') { p.maxHp += rules.relics.heart.hp; p.hp += rules.relics.heart.hp; }
  }

  function enter(s) {
    const p = s.player, t = s.grid[p.y][p.x];
    if (t === 'D') { p.keys--; s.grid[p.y][p.x] = '.'; s.version++; s.events.push({ type: 'open', what: 'door' }); }
    if (t === '>') {
      if (s.floor === rules.floors) { s.status = 'won'; s.events.push({ type: 'won' }); return; }
      s.floor++; s.score += 20;
      p.hp = Math.min(p.maxHp, p.hp + rules.player.restBetweenFloors);
      buildFloor(s);
      s.events.push({ type: 'floor', floor: s.floor });
      return;
    }
    const it = s.items.find((o) => o.x === p.x && o.y === p.y);
    if (!it || (it.price && p.gold < it.price)) return;
    if (it.price) p.gold -= it.price;
    s.items = s.items.filter((o) => o !== it && !(it.relic && o.relic));
    s.events.push({ type: 'pickup', item: it.kind, price: it.price, x: p.x, y: p.y });
    if (it.relic) addRelic(s, it.kind, false);
    else if (it.kind === 'coin') gain(s, rules.gold.coin, 'coin', p.x, p.y);
    else if (it.kind === 'key') { p.keys++; s.version++; }
    else if (it.kind === 'potion') p.potions++;
    else if (it.kind === 'steak') { p.maxHp += 2; p.hp += 2; }
  }

  function hurtEnemy(s, e, amount) {
    e.hp -= amount;
    s.events.push({ type: 'hit', target: e.kind, amount });
    if (e.hp > 0) return;
    const p = s.player;
    s.enemies = s.enemies.filter((o) => o !== e);
    if (!s.enemies.length) s.version++;
    s.events.push({ type: 'kill', target: e.kind });
    p.kills++;
    if (!e.summoned) gain(s, rules.enemies[e.kind].gold, e.kind, e.x, e.y);
    if (has(s, 'fang') && p.kills % rules.relics.fang.kills === 0 && p.hp < p.maxHp) { p.hp++; s.events.push({ type: 'heal', amount: 1 }); }
  }

  function attack(s) {
    const p = s.player, x = p.x + DIRS[p.facing][0], y = p.y + DIRS[p.facing][1];
    p.atkCd = rules.player.cooldown - (has(s, 'gloves') ? rules.relics.gloves.faster : 0);
    if (s.grid[y]?.[x] === 'C') {
      s.grid[y][x] = '.'; s.version++;
      s.events.push({ type: 'open', what: 'chest' });
      gain(s, rules.gold.chest, 'chest', x, y);
      return;
    }
    const e = enemyAt(s, x, y);
    if (!e) return;
    p.swings++;
    let amount = rules.player.damage + (has(s, 'blade') ? rules.relics.blade.damage : 0);
    if (has(s, 'lens') && p.swings % rules.relics.lens.every === 0) amount *= rules.relics.lens.times;
    hurtEnemy(s, e, amount);
  }

  // ---------- enemies ----------

  // Tiles hit by an attack. Walls stop everything.
  function ray(s, x, y, dir, length) {
    const cells = [];
    for (let r = 1; r <= length; r++) {
      const cx = x + DIRS[dir][0] * r, cy = y + DIRS[dir][1] * r;
      if (s.grid[cy]?.[cx] !== '.') break;
      cells.push([cx, cy]);
    }
    return cells;
  }
  function burst(s, x, y, radius) {
    const seen = new Set([y * W + x]), out = [[x, y]];
    for (const [cx, cy] of out) for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy, k = ny * W + nx;
      if (seen.has(k) || Math.max(Math.abs(nx - x), Math.abs(ny - y)) > radius || s.grid[ny]?.[nx] !== '.') continue;
      seen.add(k); out.push([nx, ny]);
    }
    return out;
  }
  function aim(s, e, length) {
    const p = s.player;
    if ((e.x === p.x) === (e.y === p.y)) return null;
    const cells = ray(s, e.x, e.y, e.x === p.x ? (p.y < e.y ? 0 : 2) : (p.x > e.x ? 1 : 3), length);
    return cells.some(([x, y]) => x === p.x && y === p.y) ? cells : null;
  }
  const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  function chooseAttack(s, e, r) {
    const p = s.player;
    if (e.kind === 'goblin') return dist(e, p) <= 1 ? { move: 'bite', cells: burst(s, e.x, e.y, 1).filter(([x, y]) => dist(e, { x, y }) <= 1) } : null;
    if (e.kind === 'archer' || e.kind === 'charger') { const cells = aim(s, e, r.range); return cells && { move: e.kind === 'archer' ? 'arrow' : 'charge', cells }; }
    if (e.kind === 'warlock') {
      const angry = e.hp <= e.maxHp / 2;
      if (angry && e.timer % 2 === 1 && dist(e, p) <= 9) return { move: 'nova', cells: [0, 1, 2, 3].flatMap((d) => ray(s, e.x, e.y, d, 8)) };
      if (Math.max(Math.abs(e.x - p.x), Math.abs(e.y - p.y)) <= 2) return { move: 'slam', cells: burst(s, e.x, e.y, 2) };
    }
    return null;
  }

  function land(s, e, r) {
    const p = s.player;
    e.cd = r.cooldown; e.timer++;
    s.events.push({ type: 'swing', by: e.kind });
    const hit = e.cells.some(([x, y]) => x === p.x && y === p.y);
    if (e.move === 'charge') {
      for (const [x, y] of e.cells) { if ((x === p.x && y === p.y) || enemyAt(s, x, y)) break; e.x = x; e.y = y; }
    }
    if (e.kind === 'warlock' && e.hp <= e.maxHp / 2 && s.enemies.length <= rules.enemies.warlock.maxMinions) {
      const c = burst(s, e.x, e.y, 2).find(([x, y]) => !enemyAt(s, x, y) && !(x === p.x && y === p.y));
      if (c) { spawn(s, 'goblin', { x: c[0], y: c[1] }); s.enemies.at(-1).summoned = true; }
    }
    e.cells = null;
    if (!hit) return;
    const amount = Math.max(1, r.damage - (has(s, 'plate') ? rules.relics.plate.blocks : 0));
    p.hp -= amount;
    s.events.push({ type: 'damage', by: e.kind, amount, warningTicks: r.windup });
    if (p.hp <= 0 && s.status === 'playing') { s.status = 'lost'; s.events.push({ type: 'lost', by: e.kind }); return; }
    if (has(s, 'thorns')) hurtEnemy(s, e, rules.relics.thorns.damage);
  }

  function enemyTurn(s, e) {
    const p = s.player, r = rules.enemies[e.kind];
    if (e.cd > 0) e.cd--;
    if (e.moveCd > 0) e.moveCd--;
    if (e.windup > 0) { if (--e.windup === 0) land(s, e, r); return; }
    if (e.kind === 'shaman' && e.cd === 0) {
      const friend = s.enemies.find((o) => o !== e && o.hp < o.maxHp && dist(o, e) <= r.range);
      if (friend) { friend.hp = Math.min(friend.maxHp, friend.hp + r.heals); e.cd = r.cooldown; s.events.push({ type: 'mend', by: e.kind }); }
    }
    if (e.cd === 0 && e.kind !== 'shaman') {
      const a = chooseAttack(s, e, r);
      if (a) { e.windup = r.windup; e.cells = a.cells; e.move = a.move; s.events.push({ type: 'telegraph', by: e.kind }); return; }
    }
    const d = dist(e, p);
    if (e.moveCd > 0 || d > r.sight || d <= 1) return;
    e.moveCd = r.moveEvery;
    let dir;
    if (rand(s) < 0.25) dir = int(s, 4);
    else {
      const dx = p.x - e.x, dy = p.y - e.y;
      dir = Math.abs(dx) > Math.abs(dy) || (Math.abs(dx) === Math.abs(dy) && rand(s) < 0.5) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      if ((e.kind === 'archer' && d < 3) || (e.kind === 'shaman' && d < 5)) dir = (dir + 2) % 4;
    }
    const x = e.x + DIRS[dir][0], y = e.y + DIRS[dir][1];
    if (s.grid[y]?.[x] === '.' && !enemyAt(s, x, y) && !(p.x === x && p.y === y)) { e.x = x; e.y = y; }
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
      const x = p.x + DIRS[dir][0], y = p.y + DIRS[dir][1];
      if (canMove(s, p.x, p.y, dir) && !enemyAt(s, x, y)) { p.x = x; p.y = y; p.moveCd = rules.player.moveEvery; enter(s); }
    } else if (action === 'attack' && p.atkCd === 0) attack(s);
    else if (action === 'potion' && p.potions > 0 && p.hp < p.maxHp) {
      p.potions--;
      const amount = Math.min(rules.player.potionHeals, p.maxHp - p.hp);
      p.hp += amount;
      s.events.push({ type: 'heal', amount });
    }
    if (s.status === 'playing') for (const e of [...s.enemies]) if (s.enemies.includes(e) && s.status === 'playing') enemyTurn(s, e);
    return s;
  }

  // ---------- what Gremlin needs (docs/ADAPTER.md) ----------

  const USE = { key: 'key', potion: 'heal', coin: 'score', steak: 'boost' };
  function observe(s) {
    const p = s.player, things = [];
    for (const o of s.items) things.push({ id: o.id, kind: o.kind, role: 'pickup', use: USE[o.kind] ?? 'gear', choice: o.relic ? 'relic' : undefined, price: o.price, x: o.x, y: o.y });
    s.grid.forEach((row, y) => { const x = row.indexOf('C'); if (x >= 0) things.push({ id: `chest${s.floor}`, kind: 'chest', role: 'interact', x, y }); });
    for (const e of s.enemies) {
      const r = rules.enemies[e.kind];
      things.push({ id: e.id, kind: e.kind, role: 'enemy', x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, boss: e.kind === 'warlock',
        danger: e.windup > 0 ? { age: r.windup - e.windup, inTicks: e.windup, cells: e.cells } : undefined });
    }
    return {
      floor: s.floor, score: s.score, goal: s.goal, things,
      player: { x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, facing: p.facing, canAttack: p.atkCd === 0, canMove: p.moveCd === 0, heals: p.potions, gold: p.gold, range: 1, gear: [...p.relics] },
    };
  }

  const maps = new WeakMap();
  function map(s) {
    const old = maps.get(s);
    if (old?.version === s.version) return old.rows;
    const rows = s.grid.map((row) => row.map((c) => NAMES[c]));
    maps.set(s, { version: s.version, rows });
    return rows;
  }

  return {
    name, ticksPerSecond: 10, maxTicks: 6000, actions: ACTIONS, levels: ['run'], levelNames: { run: 'Full run' }, floors: rules.floors, gear: RELICS,
    create, step, observe, map, canMove, giveGear: addRelic,
    version: (s) => s.version, status: (s) => s.status, events: (s) => s.events,
  };
}
