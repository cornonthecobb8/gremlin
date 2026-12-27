// A small 3D platformer. 30 ticks = 1 second, distances in meters, y is up.
// The world is made of boxes. State is one small plain object, so it is cheap to copy.

const DIRS = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
export const ACTIONS = ['wait', ...Object.keys(DIRS), 'jump', ...Object.keys(DIRS).map((d) => `${d}+jump`)];
const INPUT = Object.fromEntries(ACTIONS.map((a) => { const [d, j] = a.split('+'); return [a, { dir: DIRS[d], jump: j === 'jump' || a === 'jump' }]; }));
const TPS = 30, DT = 1 / TPS, R = 0.3, TALL = 1.2;
const SKIN = 0.001; // a hair of space, so rounding never leaves the player touching a wall sideways

export function makePlatformer({ name, rules, levels }) {
  const defs = {};
  for (const [id, l] of Object.entries(levels)) {
    defs[id] = {
      ...l,
      boxes: l.boxes.map(([kind, x, y, z, w, h, d, move], i) => ({ id: i + 1, kind, x, y, z, w, h, d, move })),
      coins: l.coins.map(([x, y, z], i) => ({ id: `coin${i + 1}`, x, y, z })),
      foes: (l.foes ?? []).map(([x, y, z, dx, dz, seconds], i) => ({ id: `foe${i + 1}`, x, y, z, dx, dz, period: seconds * TPS })),
      points: l.checkpoints ?? [],
    };
  }

  // Moving things are a function of time, so they need no state. Goes 0 to 1 and back.
  const sway = (tick, period) => { const t = (tick % period) / period; return t < 0.5 ? t * 2 : 2 - t * 2; };
  function place(b, tick) {
    if (!b.move) return b;
    const k = sway(tick, b.move[3] * TPS);
    return { ...b, x: b.x + b.move[0] * k, y: b.y + b.move[1] * k, z: b.z + b.move[2] * k };
  }
  const foeAt = (f, tick) => { const k = sway(tick, f.period); return { x: f.x + f.dx * k, y: f.y, z: f.z + f.dz * k }; };
  const isSolid = (s, b) => b.kind !== 'goal' && !(b.kind === 'door' && s.keys > 0);

  function create({ level }) {
    const d = defs[level];
    if (!d) throw new Error(`No level "${level}". Levels: ${Object.keys(defs).join(', ')}`);
    const [x, y, z] = d.start;
    return { level, tick: 0, status: 'playing', events: [], score: 0, x, y, z, vx: 0, vy: 0, vz: 0, on: 0, air: 0, hp: 3, keys: 0, point: 0, safe: 0, taken: [], keyTaken: false };
  }
  const clone = (s) => ({ ...s, taken: s.taken.slice(), events: [] });

  // Boxes touching the player at (x, y, z). The position is the middle of the feet.
  const touches = (b, x, y, z) => x + R > b.x && x - R < b.x + b.w && z + R > b.z && z - R < b.z + b.d && y + TALL > b.y && y < b.y + b.h;
  // The same, ignoring a sliver at the feet and head, so floors and ceilings do not count as walls.
  const blocks = (b, x, y, z) => touches(b, x, y, z) && y + 0.05 < b.y + b.h && y + TALL - 0.05 > b.y;

  function hurt(s, by, respawn) {
    if (s.safe > 0 && !respawn) return;
    s.hp--; s.safe = rules.safeTicks;
    s.events.push({ type: 'damage', by, amount: 1 });
    if (s.hp <= 0) { s.status = 'lost'; s.events.push({ type: 'lost', by }); return; }
    if (!respawn) return;
    const d = defs[s.level], p = s.point ? d.points[s.point - 1].back : d.start;
    [s.x, s.y, s.z] = p; s.vx = s.vy = s.vz = 0; s.on = 0;
    if (rules.coinsComeBack) s.taken = [];
    s.events.push({ type: 'respawn', at: s.point });
  }

  function step(s, action) {
    s.events = [];
    if (s.status !== 'playing') return s;
    s.tick++;
    if (s.safe > 0) s.safe--;
    const d = defs[s.level], { dir, jump } = INPUT[action], boxes = d.boxes;
    const near = [];
    for (const b of boxes) {
      if (!b.move && (b.x > s.x + 3 || b.x + b.w < s.x - 3 || b.z > s.z + 3 || b.z + b.d < s.z - 3)) continue;
      const now = place(b, s.tick);
      // Ride along with whatever we stand on.
      if (b.move && s.on === b.id) { const was = place(b, s.tick - 1); s.x += now.x - was.x; s.z += now.z - was.z; s.y = now.y + now.h; }
      if (isSolid(s, b)) near.push(now);
    }

    let tx = 0, tz = 0;
    if (dir) { const k = dir[0] && dir[1] && rules.evenDiagonals ? Math.SQRT1_2 : 1; tx = dir[0] * rules.speed * k; tz = dir[1] * rules.speed * k; }
    const grip = s.on ? 0.5 : 0.2;
    s.vx += (tx - s.vx) * grip; s.vz += (tz - s.vz) * grip;
    if (jump && s.air <= 3 && s.vy <= 0) { s.vy = rules.jump; s.air = 99; s.on = 0; s.events.push({ type: 'jump' }); }
    s.vy = Math.max(s.vy - rules.gravity * DT, -rules.maxFall);

    // Move one axis at a time and stop at walls.
    s.x += s.vx * DT;
    for (const b of near) if (blocks(b, s.x, s.y, s.z)) { s.x = s.x < b.x + b.w / 2 ? b.x - R - SKIN : b.x + b.w + R + SKIN; s.vx = 0; }
    s.z += s.vz * DT;
    for (const b of near) if (blocks(b, s.x, s.y, s.z)) { s.z = s.z < b.z + b.d / 2 ? b.z - R - SKIN : b.z + b.d + R + SKIN; s.vz = 0; }
    const feet = s.y;
    s.y += s.vy * DT;
    s.on = 0;
    for (const b of near) {
      const top = b.y + b.h, over = s.x + R > b.x && s.x - R < b.x + b.w && s.z + R > b.z && s.z - R < b.z + b.d;
      if (!over) continue;
      const lands = rules.sweptLanding ? feet >= top - 0.06 && s.y <= top : s.y <= top && s.y >= b.y;
      if (s.vy <= 0 && lands) {
        if (b.kind === 'lava') { hurt(s, 'lava', true); return s; }
        s.y = top;
        if (b.kind === 'bounce') { s.vy = rules.bounce; s.air = 99; s.events.push({ type: 'bounce' }); } else { s.vy = 0; s.on = b.id; }
      } else if (s.vy > 0 && feet + TALL <= b.y + 0.06 && s.y + TALL > b.y) { s.y = b.y - TALL; s.vy = 0; }
    }
    s.air = s.on ? 0 : s.air + 1;

    if (s.y < d.bottom) { hurt(s, 'fall', true); return s; }
    const close = (o, r) => Math.abs(o.x - s.x) < r && Math.abs(o.z - s.z) < r && o.y > s.y - 0.4 && o.y < s.y + TALL + 0.3;
    for (const f of d.foes) if (close(foeAt(f, s.tick), 0.65)) hurt(s, 'spikeball', false);
    if (s.status !== 'playing') return s;
    for (const c of d.coins) if (!s.taken.includes(c.id) && close(c, 0.6)) { s.taken.push(c.id); s.score += 10; s.events.push({ type: 'score', amount: 10, source: c.id, x: c.x, y: c.y, z: c.z }); }
    if (d.key && !s.keyTaken && close({ x: d.key[0], y: d.key[1], z: d.key[2] }, 0.7)) { s.keyTaken = true; s.keys++; s.events.push({ type: 'pickup', item: 'key' }); }
    d.points.forEach((p, i) => { if (i + 1 > s.point && s.on === p.box) { s.point = i + 1; s.events.push({ type: 'checkpoint', number: i + 1 }); } });
    for (const b of boxes) if (b.kind === 'goal' && touches(b, s.x, s.y, s.z)) { s.status = 'won'; s.events.push({ type: 'won' }); }
    return s;
  }

  function observe(s) {
    const d = defs[s.level], g = d.boxes.find((b) => b.kind === 'goal'), things = [];
    for (const c of d.coins) if (!s.taken.includes(c.id)) things.push({ id: c.id, kind: 'coin', role: 'pickup', use: 'score', x: c.x, y: c.y, z: c.z });
    if (d.key && !s.keyTaken) things.push({ id: 'key', kind: 'key', role: 'pickup', use: 'key', x: d.key[0], y: d.key[1], z: d.key[2] });
    for (const f of d.foes) things.push({ id: f.id, kind: 'spikeball', role: 'enemy', ...foeAt(f, s.tick) });
    return {
      player: { x: s.x, y: s.y, z: s.z, hp: s.hp, maxHp: 3, on: s.on, keys: s.keys },
      goal: { x: g.x + g.w / 2, y: g.y, z: g.z + g.d / 2 }, score: s.score, things,
    };
  }

  // Every box as it is right now, for drawing and for Gremlin's checks.
  function boxes(s) {
    return defs[s.level].boxes.map((b) => { const p = place(b, s.tick); return { id: b.id, kind: b.kind, moving: !!b.move, solid: isSolid(s, b), x: p.x, y: p.y, z: p.z, w: b.w, h: b.h, d: b.d }; });
  }

  return {
    name, space: '3d', ticksPerSecond: TPS, maxTicks: 9000, actions: ACTIONS, bodyRadius: R, bodyHeight: TALL,
    levels: Object.keys(levels), levelNames: Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, v.name])),
    create, clone, step, observe, boxes,
    bottom: (s) => defs[s.level].bottom,
    progress: (s) => `${s.keys}`, // anything that opens up new places
    status: (s) => s.status, events: (s) => s.events,
  };
}
