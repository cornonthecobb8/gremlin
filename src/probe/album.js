// "gremlin film <game>": pictures of everything a reviewer should have seen. For every level: what the player sees first, the
// character in every movement, every kind of thing up close, and the way through the level.
import path from 'node:path';
import { closeUp, saveSheet } from './film.js';
import { blank, cut, resize } from './picture.js';
import { openLevel } from './level.js';
import { nameOf } from '../space/versions.js';
import { below } from './sights.js';

const evenly = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));
// Of a web page, only the game and a bit around it.
const game_ = ({ picture: p, main: m }) => (m && m.w * m.h < p.w * p.h * 0.8 ? cut(p, m.x - 20, m.y - 20, m.w + 40, m.h + 40) : p);
const square = (p, side) => resize(p ?? blank(side, side, [60, 20, 20]), side, side);

export async function album(game, name, { out, log = console.log, moves = 100000 }) {
  const L = await openLevel(game, name, { out }), file = (what) => path.join(out, 'pictures', `level-${name}-${what}.png`), up = L.down ? -1 : 1, made = [];
  const add = (f, what) => { made.push(f); log(`  ${what.padEnd(14)} ${f}`); };
  try {
    // ---- what the player sees first, in full size ----
    const first = await L.start.shots('wait 0.5', 1), { picture } = first.at(-1), wide = Math.min(1280, picture.w);
    add(saveSheet([{ picture: resize(picture, wide, picture.h * wide / picture.w), label: '' }], file('start'), { title: `Level ${name}: how it begins`, wide: wide + 12, columns: 1 }), 'start');

    // ---- the character ----
    const ways = (L.flat ? ['right', 'left'] : ['right', 'left', 'up', 'down']).filter((k) => game.keys[k]), extra = [game.keys.extra ?? []].flat().slice(0, 2), acts = [['standing', L.start, 'wait 1.6']];
    for (const w of ways) acts.push([`run ${w}`, L.start, `wait 0.1, ${w} 1.5`]);
    // Stopping, and turning around: animations often get stuck in between.
    acts.push(['stop', L.start.after(`wait 0.1, ${ways[0]} 0.25`), 'wait 2.4']);
    for (const w of ways.slice(1)) acts.push([`${ways[0]}>${w}`, L.start.after(`wait 0.1, ${ways[0]} 0.3`), `${w} 0.5`]);
    if (ways.length > 2) acts.push([`${ways[2]}>${ways[0]}`, L.start.after(`wait 0.1, ${ways[2]} 0.3`), `${ways[0]} 0.5`]);
    if (game.keys.jump) acts.push(['jump', L.start, 'wait 0.2, jump 0.3, wait 1.1'], ['run+jump', L.start, `${ways[0]} 0.2, ${ways[0]}+jump 0.3, ${ways[0]} 0.6, wait 0.5`]);
    const s = L.start, feet = (await s.play('wait 0.2')).last?.at;
    if (feet) acts.push(['fall', L.place([feet[0], feet[1] + up * 7 * L.unit, ...feet.slice(2)]), 'wait 1.8']);
    for (const k of extra) acts.push([k, L.start, `wait 0.1, ${ways[0]} 0.2, ${ways[0]}+${k} 0.3, ${ways[0]} 0.4, wait 0.6`]);
    const strips = [];
    for (const [what, m, buttons] of acts) for (const q of await m.shots(buttons, 8)) strips.push({ label: `${what} ${q.s.toFixed(1)}s`, picture: square(closeUp(q.picture, q.feet, q.head), 188) });
    for (let i = 0; i < strips.length; i += 40) add(saveSheet(strips.slice(i, i + 40), file(`character-${i / 40 + 1}`), { title: `Level ${name}: the character. One row per movement. Dark red: not on the screen`, columns: 8 }), 'character');

    // ---- every kind of thing, and scenery that is only there to look at ----
    // Things move, so look where they are at the moment of the picture.
    const stay = Math.round(1.2 * L.tps), objects = await L.start.after(`wait ${stay}t`).describe() ?? L.objects;
    const kinds = new Map(), me = objects.find((o) => o.player)?.path;
    const kind = (o) => game.engine === 'web' ? /^map: /.test(o.path) ? o.path.slice(5) : /([\w$]+)(\[\d+\])*$/.exec(o.path)?.[1] ?? o.path : nameOf(o).replace(/[\d_ ()-]+$/, '') || nameOf(o), whole = new Set(objects.filter((o) => o.scripts?.length || o.shapes?.length).map((o) => o.path));
    const inside = (o) => { for (let p = o.path; p.includes('/');) { p = p.slice(0, p.lastIndexOf('/')); if (whole.has(p)) return true; } return false; }; // only a part of something else
    // What can be seen of it: often a child has the picture.
    const part = (o) => [o, ...objects.filter((q) => q.path.startsWith(`${o.path}/`))].find((q) => q.shapes?.length || q.looks);
    const all = objects.filter((o) => o.at && !o.player && !o.off && !o.text && !(me && (o.path.startsWith(`${me}/`) || o.path.startsWith(`${me}.`))) && o.path !== '.' && part(o) && !inside(o));
    // One of every script first, in case there are too many names.
    const scripts = new Set(), first_ = all.filter((o) => o.scripts?.length && !scripts.has(o.scripts[0].script) && scripts.add(o.scripts[0].script));
    for (const o of [...first_, ...all]) if (!kinds.has(kind(o))) kinds.set(kind(o), o);
    // Stay there for a moment, because many cameras follow slowly. The player is put back after every tick, or they would fall.
    const hold = (at) => { let m = L.place(at); for (let i = 0; i < stay; i++) m = m.after('wait 1t').place(at); return m; };
    const visit = async (at, watch) => { const m = hold(at); return watch ? (await m.play('wait 1t', { watch })).last : (await m.shots('wait 1t', 1)).at(-1); };
    const near = [], ahead = [], some = [...kinds].slice(0, 20);
    for (const [what, o] of some) {
      const q = await visit([o.at[0] - 1.6 * L.unit, o.at[1] + up * 0.6 * L.unit, ...o.at.slice(2)]);
      near.push({ label: what, picture: square(closeUp(q.picture, q.feet, q.head, 6), 300) });
    }
    if (near.length) add(saveSheet(near, file('things'), { title: `Level ${name}: every kind of thing, with the player put next to it`, columns: 5 }), 'things');

    // ---- what happens when the player gets to them ----
    const touched = [];
    for (const [what, o] of some.filter(([, o]) => objects.some((q) => (q === o || q.path.startsWith(`${o.path}/`)) && q.scripts?.length)).slice(0, 8)) {
      const go = async (name, m, buttons) => { const row = (await m.shots(buttons, 8)).map((q) => ({ label: `${name} ${q.s.toFixed(1)}s`, near: closeUp(q.picture, q.feet, q.head, 4) })); if (row.some((q) => q.near)) touched.push(...row.map(({ label, near: p }) => ({ label, picture: square(p, 188) }))); };
      const solid = (part(o).shapes ?? []).find((s) => !s.trigger && !s.off), box = solid ?? part(o).shapes?.[0], mid = box ? box.min.map((v, i) => (v + box.max[i]) / 2) : o.at, deep = (v) => (L.flat ? v.slice(0, 2) : v), top = box ? (up > 0 ? box.max[1] : box.min[1]) : mid[1];
      // First a little above it, until the camera is there, then right on or in it.
      await go(solid ? `on ${what}` : `in ${what}`, hold(deep([mid[0], top + up * 2.2 * L.unit, mid[2]])).place(deep([mid[0], solid ? top + up * 0.03 * L.unit : mid[1] - up * 0.4 * L.unit, mid[2]])), 'wait 1.6');
      if (!solid || !game.keys.jump) continue;
      const roof = up > 0 ? box.min[1] : box.max[1], floor = below(objects, [mid[0], roof, mid[2] ?? 0], { up, flat: L.flat, not: (q) => q === o || q === part(o) });
      if (floor && (roof - floor.top) * up < 4 * L.unit && (roof - floor.top) * up > 1.2 * L.unit) await go(`under ${what}`, hold(deep([mid[0], floor.top + up * 0.03 * L.unit, mid[2]])), 'wait 0.1, jump 0.4, wait 1.1');
    }
    for (let i = 0; i < touched.length; i += 40) add(saveSheet(touched.slice(i, i + 40), file(`touch-${i / 40 + 1}`), { title: `Level ${name}: the player put on or in things, and jumping against them from below. Dark red: not on the screen`, columns: 8 }), 'touch');

    // ---- numbers that get longer ----
    if (L.score && L.items.length) {
      const many = [];
      for (const n of [9, 99]) try { const m = L.start.after('wait 0.5').set({ [L.score]: n }).place(L.flat ? L.items[0].at.slice(0, 2) : L.items[0].at), q = (await m.shots('wait 0.8', 1)).at(-1), s = (await m.play('wait 0.8')).last?.score; if (s > n) many.push({ label: `${s} instead of ${n}`, picture: game_(q) }); } catch { /* this number cannot be changed */ }
      if (many.length) add(saveSheet(many, file('numbers'), { title: `Level ${name}: the score gets another digit`, columns: 2 }), 'numbers');
    }

    // ---- everything the player can do with the camera ----
    if (!L.flat && feet) {
      const moved = [], turns = await L.cameraButtons(), to = ways.includes('down') ? 'down' : ways[0];
      for (const k of turns.slice(0, 8)) {
        for (const q of await L.start.shots(`=${k} 3`, 3)) moved.push({ label: `${k} ${q.s.toFixed(1)}s`, picture: q.picture });
        moved.push({ label: `then ${to}`, picture: (await L.start.after(`=${k} 3`).shots(`${to} 0.4`, 1)).at(-1).picture });
      }
      if (!moved.length) for (const view of [{ turn: 90 }, { turn: 180 }, { turn: 270 }, { tilt: 30 }, { zoom: 0.4 }, { zoom: 1.8 }]) moved.push({ label: Object.entries(view)[0].join(' '), picture: (await L.start.shots('wait 1', 1, { view })).at(-1).picture });
      add(saveSheet(moved, file('camera-moves'), { title: turns.length ? `Level ${name}: the buttons that move the camera` : `Level ${name}: the camera moved by Gremlin. Only counts if a player can look like this`, columns: turns.length ? 4 : 3 }), 'camera moves');
    }

    // ---- a camera that follows the player also gets close to things: does that look right? ----
    const eye = !L.flat && feet && (await visit(feet, { eye: '@eye' })).eye;
    if (eye) {
      for (const [what, o] of some.slice(0, 9)) {
        const p = part(o), s = p.looks?.find((q) => q.min) ?? p.shapes?.find((q) => !q.trigger) ?? p.shapes?.[0], mid = s ? s.min.map((v, i) => (v + s.max[i]) / 2) : o.at, back = eye.map((v, i) => v - feet[i]), far = Math.hypot(...back), left = 1 - Math.min(0.5, (1.5 * L.unit + (s ? Math.hypot(...s.min.map((v, i) => s.max[i] - v)) / 2 : 0.5 * L.unit)) / far);
        const q = await visit(mid.map((v, i) => v - back[i] * left));
        ahead.push({ label: what, picture: q.picture });
      }
      add(saveSheet(ahead, file('camera'), { title: `Level ${name}: each kind of thing right in front of the camera`, columns: 3 }), 'camera');
    }

    // ---- the way through the level ----
    const { finished, spots } = await L.explore(moves);
    let shots = [];
    if (finished) shots = (await L.start.shots(finished.buttons, 12)).map((q) => ({ label: `${q.s.toFixed(1)}s`, picture: game_(q) }));
    else { // no goal: places that are far apart
      const apart = [];
      for (const p of spots) if (apart.every((q) => Math.hypot(p.at[0] - q.at[0], p.at[1] - q.at[1], (p.at[2] ?? 0) - (q.at[2] ?? 0)) > 3 * L.unit)) apart.push(p);
      for (const p of evenly(apart, 12)) { const q = (await L.at(p).shots('wait 0.3', 1)).at(-1); shots.push({ label: p.at.map((v) => +v.toFixed(1)).join(', '), picture: game_(q) }); }
    }
    for (let i = 0; i < shots.length; i += 6) add(saveSheet(shots.slice(i, i + 6), file(`way-${i / 6 + 1}`), { title: finished ? `Level ${name}: on the way to the goal, part ${i / 6 + 1}` : `Level ${name}: places the player can get to, part ${i / 6 + 1}`, columns: 2, wide: 1560 }), 'way');
    return made;
  } finally { L.close(); }
}
