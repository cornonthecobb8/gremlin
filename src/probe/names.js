// "gremlin names": what Gremlin found out by trying things, as a map that somebody who knows the game can correct.
import fs from 'node:fs';
import path from 'node:path';
import { ROLES, roleName } from '../engines/learn.js';

export async function names(game, { out = 'review' }) {
  if (game.engine === 'web') throw new Error('Web games do not need a map of names. If something is found wrong there, see the settings for web pages in docs/ENGINES.md.');
  const levels = [], wrong = [];
  for (let i = 0; i < game.levels.length; i += 4) await Promise.all(game.levels.slice(i, i + 4).map(async (level) => { try { const d = await game.open(level); d.close(); levels.push({ level, info: d.info, got: await game.learned(level) }); } catch (e) { wrong.push(`Level ${level} could not be opened: ${e.message.split('\n')[0]}`); } }));
  if (!levels.length) throw new Error(wrong.join('\n'));
  levels.sort((a, b) => game.levels.indexOf(a.level) - game.levels.indexOf(b.level));
  // The same kind of thing may be clear in one level and not in another.
  const kinds = new Map();
  for (const { level, got } of levels) for (const k of got?.kinds ?? []) { const all = kinds.get(k.name) ?? kinds.set(k.name, { roles: new Map(), count: 0, levels: new Set(), example: k.example, changed: new Set() }).get(k.name); if (k.role) all.roles.set(k.role, (all.roles.get(k.role) ?? 0) + k.count); all.count += k.count; all.levels.add(level); for (const c of k.changed ?? []) all.changed.add(c); }
  const things = {}, lines = [], unsure = [];
  for (const [name, k] of kinds) {
    const roles = [...k.roles].sort((a, b) => b[1] - a[1]).map(([r]) => roleName(r)), where = `${k.count}x in level ${[...k.levels].join(', ')}, such as "${k.example}"`;
    if (roles.length === 1) { things[name] = roles[0]; lines.push(`  ${roles[0].padEnd(11)} ${name}  (${where})`); } else unsure.push(`  ${roles.length ? `${roles.join(' or ')}?` : '?'}  ${name}  (${where})${k.changed.size ? `: touching it changes ${[...k.changed].join(', ')}` : roles.length ? '' : ': touching it does nothing that Gremlin understands'}`);
  }
  const read = (k) => levels.map((l) => l.info.sees.find((s) => s.startsWith(`${k}: `))?.slice(k.length + 2)).find(Boolean) ?? null, given = game.setup;
  const map = { keys: game.keys, player: given.player ?? levels[0].info.player, health: given.health ?? read('health'), lives: given.lives ?? read('lives'), score: given.score ?? read('score'), things: { ...things, ...given.things } };
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'names.json');
  fs.writeFileSync(file, JSON.stringify({ ...map, unsure: Object.fromEntries([...kinds].filter(([n]) => !(n in map.things)).map(([n, k]) => [n, k.example])) }, null, 2));
  console.log(`What Gremlin found out by trying things:\n\n  buttons     ${Object.entries(map.keys).map(([k, v]) => `${k} = ${[v].flat().join(' or ')}`).join(', ')}\n  player      ${map.player}\n  health      ${map.health ?? 'not found'}\n  lives       ${map.lives ?? 'not found'}\n  score       ${map.score ?? 'not found'}\n  goal        ${levels.map((l) => `level ${l.level}: ${l.info.goal ? 'found' : 'NOT FOUND'}`).join(', ')}\n\n${lines.join('\n')}${unsure.length ? `\n\nNot sure about these. If you know the code, say what they are:\n\n${unsure.join('\n')}` : ''}${wrong.length ? `\n\n${wrong.join('\n')}` : ''}`);
  console.log(`\nAll of this is in ${path.resolve(file)}. Put what is wrong or missing in gremlin.json, such as:\n\n  "health": "${map.health ?? 'GameState.health'}",\n  "things": { "${[...kinds.keys()].find((n) => !(n in map.things)) ?? Object.keys(things)[0] ?? 'Lava'}": "hazard" }\n\nA name can be that of a script, an object (with or without its number), a group or tag, or a path. It can be: ${Object.keys(ROLES).join(', ')}.`);
  return 0;
}
