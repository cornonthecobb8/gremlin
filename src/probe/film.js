// Takes pictures of the real game while it is played, and puts them on one sheet. For AIs that look for problems
// that can only be seen. See docs/REVIEW.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blank, cut, decode, encode, sheet } from './picture.js';

let made = 0;
const safe = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
export const saveSheet = (list, file, options) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, encode(sheet(list, options))); return path.resolve(file); };

// A square around the player. Bodies are taller than wide, and arms, hats and tails stick out.
export function closeUp(picture, feet, head, room = 2.4) {
  if (!feet || !head) return null;
  const tall = Math.max(24, Math.hypot(feet[0] - head[0], feet[1] - head[1])), side = tall * room, x = (feet[0] + head[0]) / 2, y = (feet[1] + head[1]) / 2;
  return x < -tall || y < -tall || x > picture.w + tall || y > picture.h + tall ? null : cut(picture, x - side / 2, y - side / 2, side, side);
}

// `n` pictures, spread evenly over the time that these buttons take.
export const spread = (from, long, n) => [...new Set(n === 1 ? [from + long] : Array.from({ length: n }, (_, i) => from + Math.max(1, Math.round(((i + 1) * long) / n))))];

// play(extra): plays the whole path and returns { pictures, ticks }. `from`: the tick at which the part to film begins.
// `view`: look from somewhere else, { turn: 90, tilt: 20, zoom: 0.5 }. Only in 3D.
export async function shoot({ play, from, ticks, view }) {
  const album = fs.mkdtempSync(path.join(os.tmpdir(), 'gremlin-film-'));
  try {
    const r = await play({ shots: ticks, album: album.replaceAll('\\', '/'), ...(view && { view }) });
    if (!r.pictures?.length) throw new Error('No pictures came back. Can this computer show a window? On one without a screen, "xvfb-run" may help.');
    // A web page has not been drawn yet: a browser does that now.
    const drawn = r.pictures[0][1].endsWith('.json') ? await (await import('../engines/web/develop.js')).develop(r.pictures.map(([, file]) => JSON.parse(fs.readFileSync(file, 'utf8')))) : r.pictures.map(([, file]) => ({ picture: decode(fs.readFileSync(file), file) }));
    return { ...r, shots: r.pictures.map(([tick, , feet, head], i) => { const { picture, main } = drawn[i], on = (p) => (p && main ? [main.x + p[0] * main.w / main.width, main.y + p[1] * main.h / main.height] : p); return { tick, picture, main, feet: on(feet), head: on(head), at: r.ticks[tick - 1]?.at }; }) };
  } finally { fs.rmSync(album, { recursive: true, force: true }); }
}

export async function film({ play, from, parts, tps, out, level, every = 0.25, close = false, title, columns, most = 48, view, last = false }) {
  const long = parts.reduce((n, p) => n + p[1], 0), step = Math.max(1, Math.round(every * tps), Math.ceil(long / most)), ticks = [];
  if (last) ticks.push(from + long); else for (let t = 1; t <= long; t += step) ticks.push(from + t);
  const doing = (t) => { for (const [buttons, n] of parts) { if (t <= n) return buttons.join('+'); t -= n; } return ''; };
  const r = await shoot({ play, from, ticks, view }), name = (title ?? parts.map(([b, n]) => `${b.join('+') || 'wait'} ${+(n / tps).toFixed(2)}`).join(', ')) + (view ? ` (camera moved: ${Object.entries(view).map(([k, v]) => `${k} ${v}`).join(', ')})` : '');
  const list = r.shots.map((q) => ({ label: `${((q.tick - from) / tps).toFixed(2)}s ${doing(q.tick - from)}`, picture: close ? closeUp(q.picture, q.feet, q.head, close === true ? undefined : close) ?? blank(200, 200, [60, 20, 20]) : q.picture }));
  // Close-ups have the size of the player on the screen, which can change when the camera moves.
  const side = close && Math.max(120, Math.min(260, Math.max(...list.map((q) => q.picture.w)))), even = close && !last ? list.map((q) => ({ ...q, picture: cutTo(q.picture, side) })) : list;
  const file = saveSheet(even, path.join(out, 'pictures', `${String(++made).padStart(2, '0')}-level-${level}-${safe(name)}.png`), { title: `Level ${level}: ${name}`, ...(last && { wide: Math.min(1560, r.shots[0].picture.w + 12) }), columns: last ? 1 : columns ?? (close ? Math.min(list.length, Math.floor(1560 / (side + 6))) : undefined) });
  return { file, shots: r.shots.map(({ picture, ...q }) => q), last: r.ticks.at(-1), errors: r.errors };
}
import { resize } from './picture.js';
const cutTo = (p, side) => resize(p, side, side);
