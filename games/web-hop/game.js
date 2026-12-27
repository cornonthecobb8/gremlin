// A small platformer without any library, as an example for Gremlin.
const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
const RUN = 220, GRAVITY = 1500, JUMP = 560, STEP = 1 / 60;
const pressed = {};
let screen = 'title', levelIndex = 0, level, player, coinsTaken = 0, lives = 5, clock = 0;

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  pressed[e.code] = true;
  if (e.code === 'Enter' && screen !== 'playing') { lives = 5; startLevel(screen === 'over' ? levelIndex : 0); }
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code) && player) player.wantsJump = 0.1;
});
addEventListener('keyup', (e) => { pressed[e.code] = false; });

function startLevel(n) {
  const plan = LEVELS[n];
  levelIndex = n;
  coinsTaken = 0;
  level = {
    platforms: plan.platforms.map((p) => ({ ...p, home: [p.x, p.y], solid: true, broken: 0 })),
    coins: plan.coins.map(([x, y]) => ({ x: x - 8, y: y - 8, w: 16, h: 16, taken: false })),
    spikes: plan.spikes, springs: plan.springs ?? [],
    key: plan.key && { x: plan.key[0] - 10, y: plan.key[1] - 10, w: 20, h: 20, taken: false },
    door: plan.door && { ...plan.door, open: false },
    enemies: (plan.enemies ?? []).map((e) => ({ ...e, dir: 1 })),
    flags: plan.flags.map(([x, y]) => ({ x, y: y - 48, w: 12, h: 48, raised: false })),
    goal: { x: plan.goal[0], y: plan.goal[1], w: 30, h: 50 },
  };
  player = { x: 0, y: 0, w: 24, h: 34, vx: 0, vy: 0, ground: null, coyote: 0, wantsJump: 0, respawn: plan.start };
  wakeUp();
  screen = 'playing';
}

function wakeUp() {
  [player.x, player.y] = player.respawn;
  player.vx = player.vy = 0;
  player.ground = null;
}

function die() {
  lives -= 1;
  if (lives <= 0) { screen = 'over'; return; }
  for (const p of level.platforms) if (p.crumbles) { p.solid = true; p.broken = 0; }
  wakeUp();
}

const touching = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const solids = () => [...level.platforms.filter((p) => p.solid), ...(level.door && !level.door.open ? [level.door] : [])];

function update(dt) {
  clock += dt;
  for (const p of level.platforms) {
    if (p.to) { // there and back again
      const before = p.x, length = p.to[0] - p.home[0], way = (clock * p.speed) % (2 * length);
      p.x = p.home[0] + (way < length ? way : 2 * length - way);
      if (player.ground === p) player.x += p.x - before;
    }
    if (p.broken > 0) {
      p.broken += dt;
      if (p.broken > 0.5) p.solid = false;
      if (p.broken > 3) { p.solid = true; p.broken = 0; }
    }
  }
  for (const e of level.enemies) { e.x += e.dir * e.speed * dt; if (e.x < e.from) e.dir = 1; if (e.x > e.to) e.dir = -1; }

  const way = (pressed.ArrowRight || pressed.KeyD ? 1 : 0) - (pressed.ArrowLeft || pressed.KeyA ? 1 : 0);
  player.vx = way * RUN;
  player.vy = Math.min(player.vy + GRAVITY * dt, 800);
  player.coyote = player.ground ? 0.08 : player.coyote - dt;
  player.wantsJump -= dt;
  if (player.wantsJump > 0 && player.coyote > 0) { player.vy = -JUMP; player.coyote = player.wantsJump = 0; }

  player.x += player.vx * dt;
  for (const s of solids()) if (touching(player, s)) player.x = player.x + player.w / 2 < s.x + s.w / 2 ? s.x - player.w : s.x + s.w;
  player.y += player.vy * dt;
  player.ground = null;
  for (const s of solids()) if (touching(player, s)) {
    if (player.vy > 0) { player.y = s.y - player.h; player.ground = s; if (s.crumbles && !s.broken) s.broken = dt; } else player.y = s.y + s.h;
    player.vy = 0;
  }

  for (const c of level.coins) if (!c.taken && touching(player, c)) { c.taken = true; coinsTaken += 1; }
  for (const s of level.springs) if (player.vy >= 0 && touching(player, s)) { player.vy = -JUMP * 1.35; player.ground = null; }
  for (const f of level.flags) if (!f.raised && touching(player, f)) { f.raised = true; player.respawn = [f.x, f.y]; }
  if (level.key && !level.key.taken && touching(player, level.key)) { level.key.taken = true; level.door.open = true; }
  if (touching(player, level.goal)) { if (levelIndex + 1 < LEVELS.length) startLevel(levelIndex + 1); else screen = 'won'; return; }
  if (player.y > 700 || level.spikes.some((s) => touching(player, s)) || level.enemies.some((e) => touching(player, e))) die();
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (screen !== 'title') {
    ctx.translate(-Math.round(Math.max(0, player.x - 300)), 0);
    const box = (b, color) => { ctx.fillStyle = color; ctx.fillRect(b.x, b.y, b.w, b.h); };
    for (const p of level.platforms) if (p.solid) box(p, p.crumbles ? '#c98f4e' : p.to ? '#8a6fd1' : '#4b8f3a');
    for (const s of level.springs) box(s, '#ff77aa');
    for (const s of level.spikes) box(s, '#d03030');
    for (const c of level.coins) if (!c.taken) box(c, '#ffd23e');
    for (const f of level.flags) box(f, f.raised ? '#30d060' : '#999999');
    if (level.key && !level.key.taken) box(level.key, '#ffee88');
    if (level.door && !level.door.open) box(level.door, '#7a4a22');
    for (const e of level.enemies) box(e, '#602080');
    box(level.goal, '#ffffff');
    box(player, '#e85d2a');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '20px sans-serif';
  if (screen === 'title') ctx.fillText('Press Enter to start', 300, 220);
  if (screen === 'over') ctx.fillText('Game over. Press Enter to try again', 230, 220);
  if (screen === 'won') ctx.fillText('You made it!', 340, 220);
  if (screen !== 'title') ctx.fillText(`${LEVELS[levelIndex].name}   Coins ${coinsTaken}/${level.coins.length}   Lives ${lives}`, 16, 28);
}

let last = 0, left = 0;
function frame(now) {
  left += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (left >= STEP) { if (screen === 'playing') update(STEP); left -= STEP; }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
