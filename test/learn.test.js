// Names differ from game to game. Gremlin has to find out what things are by trying them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadSetup } from '../src/engines/index.js';
import { candidates as godotButtons, findGodot } from '../src/engines/godot/launch.js';
import { candidates as unityButtons, findUnity } from '../src/engines/unity/launch.js';
import { gremlin, tempDir, types } from './helpers.js';

const tmp = tempDir(test);
const missing = (find) => { try { find(); return false; } catch { return 'this engine is not installed'; } };

// A copy of a game in which these words mean nothing any more, also in the names of scripts.
function scramble(from, name, words, kinds) {
  const to = path.join(tmp, name), nonsense = new Map(words.map((w, i) => [w, `${/^[A-Z]/.test(w) ? 'Q' : 'q'}${i.toString(36)}z`])), re = new RegExp(`(?<![A-Za-z])(${[...words].sort((a, b) => b.length - a.length).join('|')})(?![A-Za-z])`, 'g'), say = (t) => t.replace(re, (w) => nonsense.get(w));
  const copy = (at) => { for (const f of fs.readdirSync(path.join(from, at), { withFileTypes: true })) {
    const rel = path.join(at, f.name), goal = path.join(to, at, kinds.script.test(f.name) ? say(f.name) : f.name);
    if (/^(Library|Temp|Logs|obj|\.godot)$/.test(f.name)) continue;
    if (f.isDirectory()) { fs.mkdirSync(path.join(to, rel), { recursive: true }); copy(rel); } else if (kinds.text.test(f.name)) {
      // Paths to scenes stay the same. Paths to scripts change with the scripts.
      const kept = [], text = fs.readFileSync(path.join(from, rel), 'utf8').replace(/"\*?res:\/\/[^"]*"|\btype="\w+"/g, (w) => { kept.push(/\.gd"$/.test(w) ? w.replace(/\w+(?=\.gd"$)/, say) : w); return `\u0001${kept.length - 1}\u0002`; });
      fs.writeFileSync(goal, say(text).replace(/\u0001(\d+)\u0002/g, (_, i) => kept[i]));
    } else fs.copyFileSync(path.join(from, rel), goal);
  } };
  fs.mkdirSync(to, { recursive: true });
  copy('');
  return to;
}

test('the buttons a player could have are found in the project', () => {
  const g = godotButtons('games/godot-hop'), u = unityButtons('games/unity-hop');
  for (const k of ['move_left', 'move_right', 'jump']) assert.ok(g.includes(k), k);
  for (const k of ['a', 'd', 'space', 'leftarrow']) assert.ok(u.includes(k), k);
});

test('godot: a game in which every name is nonsense is understood by trying things', { skip: missing(() => findGodot()) }, async () => {
  const words = ['Game', 'Player', 'Coin', 'Key', 'Spikes', 'Checkpoint', 'Goal', 'Door', 'Crumble', 'Mover', 'Hud', 'HUD', 'COIN', 'KEY', 'CHECKPOINT', 'SPIKES', 'GOAL', 'Kind', 'kind', 'lives', 'score', 'level', 'next_level', 'out_of_lives', 'has_key', 'spawn', 'hurt', 'coyote', 'doors', 'player', 'pickup', 'crumble', 'mover', 'door', 'game', 'hud', 'block', 'move_left', 'move_right', 'move_forward', 'move_back', 'jump'];
  const dir = scramble('games/godot-hop', 'nonsense', words, { script: /\.gd$/, text: /\.(gd|tscn|godot)$/ }), code = fs.readdirSync(path.join(dir, 'scripts')).map((f) => fs.readFileSync(path.join(dir, 'scripts', f), 'utf8')).join('\n');
  assert.doesNotMatch(code, /\b(lives|score|jump|SPIKES|Player)\b/);
  const game = loadSetup(dir);
  const one = await game.open('1');
  try {
    assert.ok(['left', 'right', 'up', 'down', 'jump'].every((k) => /^q\w+z$/.test(game.keys[k])), JSON.stringify(game.keys));
    assert.ok(one.info.goal);
    assert.deepEqual([...new Set(one.info.things.map((t) => t.use))], ['score']);
    assert.deepEqual(one.info.marks.map((m) => m.use).sort(), ['checkpoint', 'hazard']);
    for (const k of ['health', 'score', 'lives']) assert.ok(one.info.sees.some((s) => s.startsWith(`${k}: `)), k);
  } finally { one.close(); }
  const two = await game.open('2');
  try { assert.deepEqual(two.info.things.map((t) => t.use).sort(), ['key', 'score']); assert.ok(two.info.goal); } finally { two.close(); }
  // And the whole test finds nothing wrong with it, like with the original.
  const r = await gremlin('test', dir, '--level', '1', '--runs', '100', '--out', path.join(tmp, 'nonsense-report'), '--json');
  assert.deepEqual(types(r), []);
  assert.ok(JSON.parse(r.stdout).summary.every((s) => s.won));
});

test('godot: an item that stays and only remembers that it was taken is still an item', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'stays'), file = path.join(dir, 'scripts', 'pickup.gd');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const text = fs.readFileSync(file, 'utf8'), one = text.replace('	if not body is Player:', '	if grabbed or not body is Player:').replace('			Game.score += 1\n			queue_free()', '			Game.score += 1\n			grabbed = true').replace('func _ready()', 'var grabbed := false\n\nfunc _ready()');
  assert.equal(one.match(/grabbed/g).length, 3);
  fs.writeFileSync(file, one);
  const d = await loadSetup(dir).open('1');
  try {
    const coins = d.info.things.filter((t) => t.use === 'score');
    assert.equal(coins.length, 2);
    assert.ok(d.info.sees.includes('score: Game.score'), d.info.sees.join());
    // Once it was touched, it counts as taken.
    const at = coins[0], r = await d.probe({ acts: [[0, 30]], pokes: [[5, { place: [at.x, at.y - 0.4, at.z] }]], watch: ['Game.score'] });
    assert.equal(r.watched.at(-1)[0], 1);
  } finally { d.close(); }
});

test('godot: a level without a goal is explored, not called impossible', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'endless'), file = path.join(dir, 'scenes', 'level1.tscn');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const text = fs.readFileSync(file, 'utf8'), less = text.replace(/\[node name="Goal"[^[]*/, '');
  assert.notEqual(less, text);
  fs.writeFileSync(file, less);
  const r = await gremlin('test', dir, '--level', '1', '--runs', '50', '--out', path.join(tmp, 'endless-report'), '--json'), report = JSON.parse(r.stdout);
  assert.ok(report.summary[0].endless); assert.equal(report.summary[0].coins, '2/2');
  assert.deepEqual(types(r), []);
});

test('godot: what the setup says about things counts', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'map');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const setup = (more) => fs.writeFileSync(path.join(dir, 'gremlin.json'), JSON.stringify({ engine: 'godot', levels: ['res://scenes/level1.tscn'], ...more }));
  setup({ things: { Spikes: 'nothing', 'crumble/Sensor': 'hazard', Coin2: 'key' } });
  const r = await gremlin('names', dir, '--out', path.join(tmp, 'names')), map = JSON.parse(fs.readFileSync(path.join(tmp, 'names', 'names.json'), 'utf8'));
  assert.match(r.stdout, /health +Game\.lives/);
  assert.equal(map.score, 'Game.score'); assert.equal(map.things.Spikes, 'nothing'); assert.equal(map.keys.jump, 'jump');
  const d = await loadSetup(dir).open('1');
  try { assert.deepEqual(d.info.things.map((t) => t.use).sort(), ['key', 'score']); assert.deepEqual(d.info.marks.map((m) => [m.use, m.path.includes('Sensor')]).sort(), [['checkpoint', false], ['hazard', true]]); } finally { d.close(); }
  setup({ learn: false, things: { Coin: 'key' } });
  const e = await loadSetup(dir).open('1');
  try { assert.deepEqual(e.info.things.map((t) => t.use), ['key', 'key']); } finally { e.close(); }
  setup({ things: { Coin: 'treasure' } });
  await assert.rejects(loadSetup(dir).open('1'), /has to be one of: goal, hazard/);
});

test('unity: health, lives, items and the goal are found by touching things', { skip: missing(() => findUnity('games/unity-hop')) }, async () => {
  const game = loadSetup('games/unity-hop'), d = await game.open('1');
  try {
    assert.ok(d.info.goal);
    assert.deepEqual(d.info.marks.map((m) => m.use).sort(), ['checkpoint', 'hazard']);
    for (const k of ['health', 'score', 'lives']) assert.ok(d.info.sees.some((s) => s.startsWith(`${k}: `)), k);
  } finally { d.close(); }
});
