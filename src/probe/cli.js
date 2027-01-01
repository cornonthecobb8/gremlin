// The commands for AI agents: "look" describes the whole game, "try" runs experiments. See docs/REVIEW.md.
import fs from 'node:fs';
import path from 'node:path';
import { openLevel } from './level.js';
import { brief } from './brief.js';
import { tryOut } from './run.js';
import { album } from './album.js';
import { sights } from './sights.js';

const CODE = { unity: /\.cs$/, godot: /\.(gd|cs|gdshader)$/, web: /\.(js|mjs|html?|css|json)$/ }, SKIP = new Set(['Library', 'Temp', 'Logs', 'obj', 'node_modules', '.git', '.godot', '.import', 'addons', 'Packages', 'TextMesh Pro', 'Plugins']);

function sources(game) {
  const out = [], walk = (dir) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { if (SKIP.has(f.name)) continue; const p = path.join(dir, f.name); if (f.isDirectory()) walk(p); else if (CODE[game.engine].test(f.name) && fs.statSync(p).size < 400000) out.push(p); } };
  walk(game.engine === 'unity' ? path.join(game.project, 'Assets') : game.project);
  return out;
}

// The number that the script itself gives a setting. Levels often change it.
function defaults(files) {
  const out = {};
  for (const f of files) { const own = (out[path.basename(f).replace(/\.\w+$/, '')] ??= {}); for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?:var\s+|\s)(\w+)(?:\s*:\s*\w+)?\s*:?=\s*(-?\d[\d.]*)f?\s*(?:;|$|#|\/\/)/gm)) own[m[1]] ??= Number(m[2]); }
  return out;
}

export async function look(game, { level, out = 'review' }) {
  if (level && !game.levels.includes(level)) throw new Error(`No level "${level}". Levels: ${game.levels.join(', ')}`);
  const names = level ? [level] : game.levels, levels = [], files = sources(game), wrong = [];
  for (let i = 0; i < names.length; i += 4) levels.push(...await Promise.all(names.slice(i, i + 4).map(async (n) => {
    try { const L = await openLevel(game, n); let far = null; if (!L.flat) { const { last } = await L.start.play('wait 2', { watch: { eye: '@eye' } }); if (last?.eye && last.at) far = Math.hypot(...last.eye.map((v, i) => v - last.at[i])); } L.close(); return { far, name: n, title: path.basename(String(game.scenes[n])).replace(/\.\w+$/, ''), flat: L.flat, down: L.down, unit: L.unit, cell: L.unit, objects: L.objects }; } catch (e) { wrong.push(`Level ${n} could not be opened: ${e.message}`); return null; }
  })));
  const { text, odd } = brief(levels.filter(Boolean), game.engine === 'web' ? {} : defaults(files), (l) => sights(l)), file = path.join(out, 'look.md');
  const head = ['# ' + game.name, '', `Made with ${game.engine}. Levels: ${game.levels.map((l) => `${l} = ${path.basename(String(game.scenes[l]))}`).join(', ')}.`, `Buttons: ${Object.entries(game.keys).map(([k, v]) => `${k} = ${[v].flat().join(' or ')}`).join(', ')}.`, ...(wrong.length ? ['', ...wrong] : []), '', '# Code to read', '', ...files.map((f) => `- ${f.replaceAll('\\', '/')} (${fs.readFileSync(f, 'utf8').split('\n').length} lines)`), ''].join('\n');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(file, `${head}\n${text}\n`);
  const all = `${head}\n${text}`.split('\n'), at = (t) => all.findIndex((l) => l.startsWith(t)) + 1;
  console.log(`${path.resolve(file)}: ${all.length} lines\n  line ${at('# Code to read')}: ${files.length} files of code\n${levels.filter(Boolean).map((l) => `  line ${at(`# Level ${l.name}`)}: level ${l.name}, ${l.objects.length} objects`).join('\n')}\n  line ${at('# Differences')}: ${odd.length} differences that may be mistakes\n  line ${at('# Every kind')}: every kind of thing`);
  for (const w of wrong) console.error(w);
  return wrong.length === names.length ? 2 : 0;
}

// Pictures: of everything, or only of what happens with these buttons.
export async function pictures(game, buttons, { level, out, every, close, last, view }) {
  if (level && !game.levels.includes(level)) throw new Error(`No level "${level}". Levels: ${game.levels.join(', ')}`);
  if (buttons) {
    const L = await openLevel(game, level ?? game.levels[0], { out });
    try { const r = await L.start.film(buttons, { every, close, last, view }); console.log(r.file); for (const e of r.errors) console.log(`error: ${e.message} (${e.where})`); } finally { L.close(); }
    return 0;
  }
  if (game.engine === 'unity' && sources(game).some((f) => /\bvoid\s+OnGUI\s*\(/.test(fs.readFileSync(f, 'utf8')))) console.log('Some scripts draw with OnGUI. That cannot be seen in the pictures.');
  let failed = 0;
  for (const n of level ? [level] : game.levels) { console.log(`Level ${n}`); try { await album(game, n, { out }); } catch (e) { failed++; console.error(`  Level ${n} could not be filmed: ${e.message}`); } }
  if (failed < (level ? 1 : game.levels.length)) console.log('\nLook at every picture. docs/REVIEW.md says what to look for.');
  return failed ? 2 : 0;
}

export async function trial(game, file, { out }) {
  if (!file) throw new Error('Which experiments? Example: gremlin try my-game/gremlin.json experiments.mjs');
  const claims = (await tryOut(game, file, { out: out ?? 'review' })).map(({ done, ...c }) => c);
  if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `claims-${path.basename(file).replace(/\.\w+$/, '')}.json`), JSON.stringify(claims, null, 2)); }
  console.log(`\n${claims.filter((c) => c.proof).length} proven, ${claims.filter((c) => c.proof === false).length} not seen, ${claims.filter((c) => c.proof === null && !c.error).length} measured, ${claims.filter((c) => c.error).length} broken experiments`);
  return claims.some((c) => c.error) ? 2 : 0;
}
