// Path finding on the level grid. Uses the game's own canMove, so one-way
// drops and locked doors are respected.
export const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const MOVES = ['up', 'right', 'down', 'left'];

// Spread out from (x, y). Returns distance and first direction for every cell.
export function flood(game, state, x, y, avoid) {
  const map = game.map(state), h = map.length, w = map[0].length;
  const dist = new Int32Array(w * h).fill(-1), first = new Int8Array(w * h).fill(-1);
  const inside = x >= 0 && y >= 0 && x < w && y < h;
  if (inside) {
    const queue = [y * w + x];
    dist[queue[0]] = 0;
    for (let q = 0; q < queue.length; q++) {
      const at = queue[q], cx = at % w, cy = (at - cx) / w;
      for (let d = 0; d < 4; d++) {
        const nx = cx + STEP[d][0], ny = cy + STEP[d][1], n = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || dist[n] >= 0) continue;
        if (map[ny][nx] === 'void' || avoid?.has(n) || !game.canMove(state, cx, cy, d)) continue;
        dist[n] = dist[at] + 1;
        first[n] = at === queue[0] ? d : first[at];
        queue.push(n);
      }
    }
  }
  return {
    w, h,
    distTo: (tx, ty) => (tx < 0 || ty < 0 || tx >= w || ty >= h ? -1 : dist[ty * w + tx]),
    dirTo: (tx, ty) => first[ty * w + tx],
    cells: () => dist.reduce((n, d) => n + (d >= 0), 0),
  };
}

// Solid things (enemies, chests) are reached by standing next to them.
export function beside(f, x, y) {
  let best = null;
  STEP.forEach(([dx, dy], d) => {
    const cx = x - dx, cy = y - dy, n = f.distTo(cx, cy);
    if (n >= 0 && (!best || n < best.dist)) best = { x: cx, y: cy, dist: n, face: d };
  });
  return best;
}

// Every tile an attack is about to hit.
export function dangerCells(e) {
  const d = e.danger;
  if (d.cells) return d.cells;
  const out = [];
  for (let y = -d.radius; y <= d.radius; y++) for (let x = -d.radius; x <= d.radius; x++) {
    if (d.shape === 'square' || Math.abs(x) + Math.abs(y) <= d.radius) out.push([e.x + x, e.y + y]);
  }
  return out;
}
export const hits = (e, x, y) => dangerCells(e).some(([a, b]) => a === x && b === y);
