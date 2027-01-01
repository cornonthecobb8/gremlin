// Turns the description of every level into something short enough to read: what each kind of thing has in common,
// where every one of them is, what is different about it, and a map.
const num = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const show = (v) => (v === null || v === undefined ? 'nothing' : Array.isArray(v) ? `[${v.map(show).join(', ')}]` : typeof v === 'object' ? `{${Object.entries(v).map(([k, q]) => `${k}: ${show(q)}`).join(', ')}}` : String(num(v)));
const stem = (name) => name.replace(/\s*\(\d+\)$/, '').replace(/[\s_-]*\d+$/, '') || name;
const minus = (a, b) => a.map((v, i) => num(v - (b[i] ?? 0)));

// An object with everything below it that belongs to it.
function wholes(objects) {
  const byPath = new Map(objects.map((o) => [o.path, o])), out = new Map(), seen = new Map();
  const neighbor = (o) => { const p = /^(.*?)#/.exec(o.path)?.[1]; return p && byPath.has(p) ? p : null; };
  for (const o of [...objects.filter((q) => !neighbor(q)), ...objects.filter(neighbor)]) {
    // In imported models, the solid part of "platform" is often called "platform#StaticBody3D" and stands next to it.
    const beside = neighbor(o), parts = (beside ? `${beside}/${o.path.slice(beside.length)}` : o.path).split('/');
    // Two objects can have the same path, so count them.
    let root = o.path;
    for (let i = 1; i < parts.length; i++) { const p = parts.slice(0, i).join('/'), q = byPath.get(p); if (q && !q.tiles && (q.scripts || q.shapes || q.looks || q.body)) { root = p; break; } }
    if (root === o.path) { const n = (seen.get(root) ?? 0) + 1; seen.set(root, n); out.set(n > 1 ? `${root} #${n}` : root, { root: o, parts: [o] }); } else { const n = seen.get(root); out.get(n > 1 ? `${root} #${n}` : root).parts.push(o); }
  }
  return [...out.values()];
}

// Everything about one object as a flat list of names and values, with places relative to the object itself.
function facts({ root, parts }, flat) {
  const out = {}, cut = (v) => (flat ? v.slice(0, 2) : v), own = `${root.path}/`;
  // The many small pictures that make up a model say little one by one.
  const decor = parts.filter((o) => o !== root && o.looks && !o.scripts && !o.shapes && !o.body && !o.text && !o.signals && !o.animator), few = decor.length < 4;
  if (!few) { const seen = decor.filter((o) => o.looks.some((l) => !l.off)); out['model'] = `${decor.length} pictures${seen.length < decor.length ? `, ${decor.length - seen.length} hidden` : ''}`; }
  for (const o of parts) {
    if (!few && decor.includes(o)) continue;
    const at = o === root ? '' : `${o.path.slice(own.length)}: `, put = (k, v) => { out[at + k] = typeof v === 'string' ? v.replaceAll(own, './').replaceAll(`-> ${root.path} `, '-> itself ') : v; };
    if (o !== root) { put('offset', cut(o.local ?? minus(o.at, root.at))); if (o.localTurn && [o.localTurn].flat().some((v) => Math.abs(v) > 0.05)) put('turn', o.localTurn); } else if (o.turn !== undefined) put('turn', o.turn);
    if (o.signals) put('signals', o.signals);
    for (const k of ['tag', 'layer', 'body', 'off', 'scale', 'camera', 'light', 'effector', 'animator', 'text', 'textOff', 'more']) if (o[k] !== undefined) put(k, o[k]);
    (o.shapes ?? []).forEach((s, i) => {
      const n = o.shapes.length > 1 ? `shape ${i + 1}` : 'shape', look = (o.looks ?? []).find((l) => !l.off) ?? (o === root ? parts.flatMap((p) => p.looks ?? []).find((l) => !l.off) : null);
      put(`${n} is`, [s.type, s.trigger && 'trigger', s.off && 'OFF', s.effector && 'effector', s.material].filter(Boolean).join(', '));
      put(`${n} size`, cut(minus(s.max, s.min)));
      if (look) put(`${n} sticks out of the picture (at its lowest and highest coordinates)`, [cut(minus(look.min, s.min)), cut(minus(s.max, look.max))]); else put(`${n} from`, cut(minus(s.min, root.at)));
    });
    (o.looks ?? []).forEach((l, i) => { const n = o.looks.length > 1 ? `picture ${i + 1}` : 'picture'; put(n, [l.picture ?? l.material ?? l.type, l.off && 'OFF', l.color, l.order !== undefined && `order ${l.order}`, l.sorting, l.mask, l.also].filter(Boolean).join(', ')); put(`${n} size`, cut(minus(l.max, l.min))); });
    for (const s of o.scripts ?? []) { if (s.script === 'MISSING SCRIPT') put('script', 'MISSING'); if (s.off) put(s.script, 'OFF'); for (const [k, v] of Object.entries(s.values ?? {})) put(`${s.script}.${k}`, Array.isArray(v) || (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v).replaceAll(own, './')) : v); }
  }
  return out;
}

export function brief(levels, defaults = {}, sights = () => []) {
  const scripted = Object.keys(defaults).length > 0; // in web games, empty values are normal // levels: [{ name, title, flat, objects, unit }]
  const kinds = new Map(), out = [], odd = [];
  for (const level of levels) for (const w of wholes(level.objects)) {
    if (w.root.tiles) continue;
    if (level.objects.some((o) => o.path.startsWith('solid ')) && w.root.name === 'solid ground') continue; // (these are on the map)
    const scripts = [...new Set(w.parts.flatMap((p) => (p.scripts ?? []).map((s) => s.script)))], key = `${stem(w.root.name)}${scripts.length ? ` (${scripts.join(', ')})` : ''}`;
    (kinds.get(key) ?? kinds.set(key, []).get(key)).push({ level, w, facts: facts(w, level.flat) });
  }
  for (const level of levels) odd.push(...sights(level));
  const letters = new Map(), pool = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'];
  for (const key of kinds.keys()) { const want = key[0].toUpperCase(); const i = pool.indexOf(want) >= 0 ? pool.indexOf(want) : pool.indexOf(key[0].toLowerCase()) >= 0 ? pool.indexOf(key[0].toLowerCase()) : 0; letters.set(key, pool.splice(i, 1)[0] ?? '?'); }

  // The same script on things with other names: is one of them several times slower or bigger than all the others?
  const byScript = new Map();
  for (const level of levels) for (const o of level.objects) if (!o.player) for (const s of o.scripts ?? []) if (s.script) for (const [k, v] of Object.entries(s.values ?? {})) if (typeof v === 'number') { const key = `${s.script}.${k}`; (byScript.get(key) ?? byScript.set(key, []).get(key)).push({ o, level, v }); }
  for (const [key, all] of byScript) {
    if (all.length < 3 || /level|number|order|index|\bid$/i.test(key)) continue;
    const sorted = all.map((q) => Math.abs(q.v)).sort((p, q) => p - q), [a, b] = sorted, [y, z] = sorted.slice(-2), none = all.filter((q) => q.v === 0);
    const say = (q, what) => odd.push(`${key.split('.')[0]} "${q.o.path}" in level ${q.level.name}: ${key} is ${show(q.v)}, ${what}`);
    if (none.length && none.length < all.length / 2) { for (const q of none) if (!odd.some((t) => t.includes(`"${q.o.path}" in level ${q.level.name}: ${key} is`) || t.includes(`"${q.o.path}" in level ${q.level.name}: ${key.split('.')[1]}`))) say(q, `the others have ${show(sorted.find((v) => v))} to ${show(z)}`); continue; }
    if (a && b / a > 1.8) say(all.find((q) => Math.abs(q.v) === a), `the others have ${show(b)} to ${show(z)}`);
    if (y && z / y > 1.8) say(all.find((q) => Math.abs(q.v) === z), `the others have ${show(a)} to ${show(y)}`);
  }
  const lost = new Map(); // paths in the code that lead nowhere
  for (const level of levels) for (const o of level.objects) for (const p of o.lost ?? []) { const key = `${o.scripts?.[0]?.script}: the code uses the path "${p}"`; (lost.get(key) ?? lost.set(key, new Set()).get(key)).add(level.name); }
  for (const [key, where] of lost) odd.unshift(`${key}, but there is no such thing when the level begins (level ${[...where].join(', ')})`);
  for (const level of levels) if (!level.flat) for (const w of wholes(level.objects)) {
    const m = !w.root.player && w.parts.some((p) => (p.shapes ?? []).some((s) => !s.trigger)) && /not the same size|cannot see it/.exec(gapOf(w, 0.4));
    if (m) odd.unshift(`"${w.root.path}" in level ${level.name} ${m[0] === 'cannot see it' ? 'is solid but has no picture' : `looks different from what is solid: ${gapText(w)}`}`);
  }
  // Plain floors and walls that look like what they are only have to be in the list of solid things.
  const dull = (a) => { const { root, parts } = a.w; return !a.level.flat && !root.tag && parts.every((p) => !p.scripts && !p.signals && !p.text && !p.camera && !p.light && !p.animator && !p.more) && (parts.some((p) => p.shapes?.length) ? !gapOf(a.w) : true); };
  for (const [key, all] of kinds) if (all.every(dull)) kinds.delete(key);
  out.push('# Every kind of thing in the game', '', 'What all of them share comes first. After each one: only what is different about it. Coordinates are the game\'s own.', '');
  for (const [key, all] of kinds) {
    const loud = !key.startsWith('variables of'), names = [...new Set(all.flatMap((a) => Object.keys(a.facts)))], common = {};
    for (const n of names) {
      const counts = new Map();
      for (const a of all) { const v = JSON.stringify(a.facts[n]) ?? 'nothing'; counts.set(v, (counts.get(v) ?? 0) + 1); }
      const [v, times] = [...counts].sort((a, b) => b[1] - a[1])[0];
      if (times > all.length / 2 || all.length === 1) common[n] = v;
      // One that is several times slower, bigger or stronger than the others.
      const values = all.map((a) => a.facts[n]);
      if (loud && all.length >= 3 && !/order$|number$|index$/i.test(n) && values.every((q) => typeof q === 'number' && q)) for (const a of all) { const rest = all.filter((q) => q !== a).map((q) => Math.abs(q.facts[n])).sort((p, q) => p - q), mine = Math.abs(a.facts[n]), mid = rest[rest.length >> 1]; if ((mine < mid / 2.5 && mine < rest[0] / 1.8) || (mine > mid * 2.5 && mine > rest.at(-1) * 1.8)) odd.push(`${key} "${a.w.root.path}" in level ${a.level.name}: ${n} is ${show(a.facts[n])}, the others are ${show(rest[0])} to ${show(rest.at(-1))}`); }
      // Settings of a script say more than places and sizes, so there it is enough if most agree.
      if (loud && all.length >= 4 && times >= all.length * (/\w\.\w+$/.test(n) ? 0.6 : 0.75) && times < all.length && !/ size$|^offset|text$|level_name|title|order$|number$|index$|: turn$|sticks out/i.test(n)) for (const a of all) { if (/turn$|offset$|sticks out/.test(n) && JSON.stringify(a.w.root.turn) !== JSON.stringify(all.find((q) => (JSON.stringify(q.facts[n]) ?? 'nothing') === v).w.root.turn)) continue; const mine = JSON.stringify(a.facts[n]) ?? 'nothing'; if (mine !== v) odd.push(`${key} "${a.w.root.path}" in level ${a.level.name}: ${n} is ${show(a.facts[n])}, but ${times} of ${all.length} have ${show(v === 'nothing' ? null : JSON.parse(v))}`); }
    }
    for (const [n, v] of Object.entries(common)) {
      if (loud && scripted && /^("none"|null|"MISSING")$/.test(v) || /: ?"?none"?|MISSING/.test(v) && !/text$/.test(n)) odd.push(`${key}: ${n} is empty or missing (${show(v === 'nothing' ? null : JSON.parse(v))})`);
      const m = /(\w+)\.(\w+)$/.exec(n), own = m && defaults[m[1]]?.[m[2]];
      if (own != null && v !== 'nothing' && typeof JSON.parse(v) === 'number' && (JSON.parse(v) === 0 ? own !== 0 : Math.max(Math.abs(JSON.parse(v) / own), Math.abs(own / JSON.parse(v))) > 1.35)) odd.push(`${key}: ${n} is ${show(JSON.parse(v))} in ${all.length === 1 ? 'the only one' : 'most of them'}, but the script itself says ${own}`);
    }
    // Parts that bob or spin are somewhere else in each of them, which says nothing.
    const restless = new Set(all.length < 6 ? [] : names.filter((n) => /: (offset|turn)$|sticks out|size$/.test(n) && new Set(all.map((a) => JSON.stringify(a.facts[n]))).size > all.length * 0.6));
    out.push(`## ${letters.get(key)} = ${key}, ${all.length}x`, '', Object.entries(common).filter(([, v]) => v !== 'nothing').map(([n, v]) => `${n}: ${show(JSON.parse(v))}`).join('; ') || '(nothing in common)', '');
    if (all.length > 1 || all[0].w.root.at) for (const a of all) {
      const own = names.filter((n) => !restless.has(n) && (JSON.stringify(a.facts[n]) ?? 'nothing') !== common[n] && !(common[n] === undefined && a.facts[n] === undefined)).map((n) => `${n}: ${show(a.facts[n])}`);
      out.push(`- level ${a.level.name} "${a.w.root.path}" at ${show(a.level.flat ? a.w.root.at.slice(0, 2) : a.w.root.at)}${a.w.root.off ? ' (switched off)' : ''}${own.length ? `; ${own.join('; ')}` : ''}`);
    }
    out.push('');
  }
  const maps = [];
  for (const level of levels) maps.push(`# Level ${level.name}${level.title ? ` (${level.title})` : ''}`, '', ...(level.flat ? map2d(level, kinds, letters) : list3d(level)), '');
  return { text: [...maps, '# Differences that may be mistakes', '', 'Most of these will be on purpose. Think about what each one means for the player.', '', ...(odd.length ? [...new Set(odd)].map((o) => `- ${o}`) : ['none']), '', ...out].join('\n'), odd };
}

// In levels that are made of blocks, most blocks have the same height.
function usual(objects) {
  const n = new Map();
  for (const o of objects) if (/^solid /.test(o.path)) { const h = num(o.shapes[0].max[1] - o.shapes[0].min[1]); n.set(h, (n.get(h) ?? 0) + 1); }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 5 ? best[0] : null;
}

// The level from the side. # and = are solid, letters are things (see the list of kinds).
function map2d(level, kinds, letters) {
  const { objects } = level, tiles = objects.filter((o) => o.tiles), cell = tiles[0] ? Math.abs(tiles[0].tiles.cell[0]) : usual(objects) ?? level.cell ?? 1, up = level.down ? -1 : 1;
  const all = [...kinds].flatMap(([key, list]) => list.filter((a) => a.level === level).map((a) => ({ key, a }))), solid = [], things = [];
  for (const { key, a } of all) {
    const shapes = a.w.parts.flatMap((p) => (p.shapes ?? []).filter((s) => !s.off)), boxes = shapes.filter((s) => s.max[0] - s.min[0] < 400 * cell);
    if (boxes.length) for (const s of boxes) (s.trigger || a.w.parts.some((p) => p.player) ? things : solid).push([letters.get(key), s, a]);
  }
  for (const o of objects) if (o.name === 'solid ground') solid.push([/^tile (\S)/.exec(o.more ?? '')?.[1] ?? '#', o.shapes[0], { w: { root: o } }]);
  const x = [], y = [];
  for (const t of tiles) { const m = t.tiles; x.push(m.left, m.left + (m.rows[0]?.length ?? 0) * cell); y.push(m.top, m.top - up * m.rows.length * cell); }
  for (const [, s] of solid) { x.push(s.min[0], s.max[0]); y.push(s.min[1], s.max[1]); }
  // Huge areas, such as the one far below the level that catches falling players, would leave no room for the rest.
  const span = [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)], huge = (s) => s.max[0] - s.min[0] > Math.max(span[0] * 1.2, 40 * cell) || s.max[1] - s.min[1] > Math.max(span[1] * 1.2, 40 * cell), far = [];
  for (const [, s, a] of things) if (huge(s)) far.push(`${a.w.root.path}: x ${num(s.min[0])} to ${num(s.max[0])}, y ${num(s.min[1])} to ${num(s.max[1])}`); else { x.push(s.min[0], s.max[0]); y.push(s.min[1], s.max[1]); }
  things.splice(0, things.length, ...things.filter(([, s]) => !huge(s)));
  if (!x.length) return ['(nothing to draw)'];
  let step = cell; while ((Math.max(...x) - Math.min(...x)) / step > 230) step *= 2;
  const left = Math.floor(Math.min(...x) / step) * step, top = up > 0 ? Math.ceil(Math.max(...y) / step) * step : Math.floor(Math.min(...y) / step) * step, w = Math.ceil((Math.max(...x) - left) / step), h = Math.min(220, Math.ceil(Math.abs((up > 0 ? Math.min(...y) : Math.max(...y)) - top) / step));
  const grid = Array.from({ length: h }, () => Array(w).fill('.')), put = (px, py, c) => { const i = Math.floor((px - left) / step + 1e-6), j = Math.floor((up > 0 ? top - py : py - top) / step + 1e-6); if (grid[j]?.[i] !== undefined) grid[j][i] = c; };
  const fill = (s, c) => { for (let px = s.min[0] + step * 0.3; ; px += step) { const qx = Math.min(px, s.max[0] - 0.01); for (let py = s.min[1] + step * 0.3; ; py += step) { const qy = Math.min(py, s.max[1] - 0.01); put(qx, qy, c); if (py >= s.max[1] - 0.01) break; } if (px >= s.max[0] - 0.01) break; } };
  const kindsOf = [];
  for (const t of tiles) { const m = t.tiles; kindsOf.push(`${t.path}: ${m.kinds.join(', ')}${t.shapes ? '' : ' (no collider)'}`); m.rows.forEach((r, j) => [...r].forEach((c, i) => { if (c !== '.') put(m.left + (i + 0.5) * cell, m.top - up * (j + 0.5) * cell, /not solid/.test(m.kinds[c.charCodeAt(0) - 65] ?? '') || !t.shapes ? '~' : /invisible/.test(m.kinds[c.charCodeAt(0) - 65] ?? '') ? '%' : '#'); })); }
  for (const [c, s] of solid) fill(s, c);
  for (const [c, s] of things) fill(s, c);
  const used = [...new Set([...solid, ...things].map(([c]) => c))];
  const rule = Array.from({ length: w }, (_, i) => (i % 10 === 0 ? '|' : ' ')).join(''), nums = Array.from({ length: Math.ceil(w / 10) }, (_, i) => String(num(left + i * 10 * step)).padEnd(10)).join('');
  return [`One character is ${num(step)} wide.${far.length ? ` Too big to draw: ${far.join('; ')}.` : ''} ${tiles.length ? `Tiles: ${kindsOf.join('; ')}. # solid, ~ not solid, % solid but invisible.` : ''} Letters: ${objects.some((o) => /^tile/.test(o.more ?? '')) ? 'What is solid is drawn with the letter it has in the game\'s own map. ' : ''}${used.filter((c) => [...letters.values()].includes(c)).map((c) => `${c} ${[...letters].find(([, l]) => l === c)[0].replace(/ \(.*/, '')}`).join(', ')}.`, '', '```', `        ${nums}`, `        ${rule}`, ...grid.map((r, j) => `${String(num(top - up * j * step)).padStart(7)} ${r.join('')}`), '```'];
}

// In words: where does the picture go on although nothing is solid there, or the other way round?
function gapText({ parts }) {
  const ends = (l) => [0, 1, 2].map((i) => [Math.min(...l.map((s) => s.min[i])), Math.max(...l.map((s) => s.max[i]))]), on = parts.flatMap((p) => (p.shapes ?? []).filter((s) => !s.off)), solid = ends(on.some((s) => !s.trigger) ? on.filter((s) => !s.trigger) : on), look = ends(parts.flatMap((p) => (p.looks ?? []).filter((l) => !l.off))), out = [];
  ['x', 'y', 'z'].forEach((axis, i) => { for (const [e, s] of [[0, -1], [1, 1]]) { const more = (look[i][e] - solid[i][e]) * s; if (Math.abs(more) > 0.4) out.push(more > 0 ? `at ${axis} ${show(Math.min(look[i][e], solid[i][e]))} to ${show(Math.max(look[i][e], solid[i][e]))} the player sees something that is not solid` : `at ${axis} ${show(Math.min(look[i][e], solid[i][e]))} to ${show(Math.max(look[i][e], solid[i][e]))} it is solid where nothing is to be seen`); } });
  return out.join('; ') || 'compare it in the list of solid things';
}

// How much the picture of something is bigger or smaller than what is solid about it, if it is.
function gapOf({ parts }, limit = 0.12) {
  const box = (l) => (l.length ? [l.reduce((m, s) => m.map((v, i) => Math.min(v, s.min[i])), [1e9, 1e9, 1e9]), l.reduce((m, s) => m.map((v, i) => Math.max(v, s.max[i])), [-1e9, -1e9, -1e9])] : null);
  const on = parts.flatMap((p) => (p.shapes ?? []).filter((s) => !s.off)), solid = box(on.some((s) => !s.trigger) ? on.filter((s) => !s.trigger) : on), look = box(parts.flatMap((p) => (p.looks ?? []).filter((l) => !l.off)));
  if (!solid || !look) return solid ? 'the player cannot see it (no picture)' : look ? 'only a picture, nothing solid' : 'nothing solid, no picture';
  const gap = [minus(solid[0], look[0]), minus(look[1], solid[1])];
  return gap.flat().some((v) => Math.abs(v) > limit) ? `the picture is not the same size: x ${show(look[0][0])} to ${show(look[1][0])}, y ${show(look[0][1])} to ${show(look[1][1])}, z ${show(look[0][2])} to ${show(look[1][2])}` : '';
}

// In 3D a map does not help much, so list what is solid.
function list3d(level) {
  const all = wholes(level.objects).filter((w) => !w.root.player), where = (min, max) => `x ${show(min[0])} to ${show(max[0])}, y ${show(min[1])} to ${show(max[1])}, z ${show(min[2])} to ${show(max[2])}`;
  const lines = [], only = [];
  for (const w of all) {
    const solid = w.parts.flatMap((p) => (p.shapes ?? []).filter((s) => !s.trigger).map((s) => ({ p, s }))), looks = w.parts.flatMap((p) => (p.looks ?? []).filter((l) => !l.off)), gap = gapOf(w), scripts = [...new Set(w.parts.flatMap((p) => (p.scripts ?? []).map((s) => s.script)))];
    for (const { p, s } of solid) lines.push(`- ${p.path}: ${where(s.min, s.max)}${s.off ? ' (switched off)' : ''}${scripts.length ? ` (${scripts.join(', ')})` : ''}${gap && solid.length === 1 ? `; ${gap}` : ''}`);
    if (!solid.length && !w.parts.some((p) => p.shapes || p.scripts)) for (const l of looks) if (l.min && l.max[0] - l.min[0] >= 0.8 && l.max[2] - l.min[2] >= 0.8) only.push(`- ${w.root.path}: ${where(l.min, l.max)}`);
  }
  return ['Solid things (x, y and z from-to, y is up):', '', ...lines, '', 'Pictures of some size without anything solid, so the player falls or walks through them:', '', ...(only.length ? only.slice(0, 80) : ['none'])];
}
