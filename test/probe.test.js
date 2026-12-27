// "look" and "try": what an AI uses to review a game.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadSetup } from '../src/engines/index.js';
import { findGodot } from '../src/engines/godot/launch.js';
import { findUnity } from '../src/engines/unity/launch.js';
import { brief } from '../src/probe/brief.js';
import { openLevel, readButtons } from '../src/probe/level.js';
import { tryOut } from '../src/probe/run.js';
import { ownPlaces } from '../src/space/cli.js';
import { gremlin, tempDir } from './helpers.js';

const tmp = tempDir(test);
const missing = (find) => { try { find(); return false; } catch { return 'this engine is not installed'; } };

test('buttons are written as names and seconds', () => {
  assert.deepEqual(readButtons('right 0.5, right+jump 3t, wait 0.1, jump! 0.02', 60), [[['right'], 30, false], [['right', 'jump'], 3, false], [[], 6, false], [['jump'], 1, true]]);
  assert.throws(() => readButtons('right', 60), /not like/);
});

test('the summary says what is odd about a thing', () => {
  const vent = (n, wait, extra = {}) => ({ path: `Vents/Vent${n}`, name: `Vent${n}`, at: [n * 5, 0, 0], scripts: [{ script: 'Vent', values: { wait, power: 2 } }], shapes: [{ type: 'Box', trigger: true, min: [n * 5, 0, 0], max: [n * 5 + 1, 1, 1] }], ...extra });
  const floor = { path: 'Ledge', name: 'Ledge', at: [0, 0, 0], shapes: [{ type: 'Box', min: [0, 0, 0], max: [4, 1, 4] }], looks: [{ type: 'Mesh', min: [0, 0, 0], max: [6, 1, 4] }] };
  const raft = (n, time) => ({ path: `Raft${n}`, name: ['Boat', 'Log', 'Tub'][n], at: [0, 0, n], scripts: [{ script: 'Mover', values: { time } }], lost: n ? [] : ['Box/Title'] });
  const { text, odd } = brief([{ name: '1', flat: false, unit: 1, objects: [vent(1, 1), vent(2, 1), vent(3, 0), vent(4, 1), vent(5, 1), floor, raft(0, 2), raft(1, 2.5), raft(2, 9)] }], { Vent: { wait: 1, power: 3 } });
  assert.ok(odd.some((o) => /Vent3.*wait is 0, but 4 of 5 have 1/.test(o)), odd.join('\n'));
  assert.ok(odd.some((o) => /power is 2.*the script itself says 3/.test(o)), odd.join('\n'));
  assert.ok(odd.some((o) => /Ledge.*at x 4 to 6 the player sees something that is not solid/.test(o)), odd.join('\n'));
  assert.ok(odd.some((o) => /Raft2.*Mover\.time is 9, the others have 2 to 2\.5/.test(o)), odd.join('\n'));
  assert.ok(odd.some((o) => /Mover: the code uses the path "Box\/Title"/.test(o)), odd.join('\n'));
  assert.match(text, /Ledge: x 0 to 4.*the picture is not the same size: x 0 to 6/);
});

test('an experiment that breaks does not stop the others', async () => {
  const file = path.join(tmp, 'mixed.mjs');
  fs.writeFileSync(file, `export default async ({ level, claim, measure }) => {
    await claim('broken', async () => { const L = await level(1); await L.start.play('sideways'); });
    await claim('wrong name', async () => { const L = await level(1); L.place('Nothing'); });
    await claim('true', async (note) => { const L = await level(1), r = await L.start.play('right 0.5'); note(r.table(0.1)); return r.last.at[0] > r.ticks[0].at[0] + 20; });
    await claim('false', () => false);
    await measure('how far', async (note) => { const L = await level(1), r = await L.start.play('right 0.2'); note(r.last.at); });
    await claim('on something', async () => { const L = await level(1), m = await L.start.after('wait 0.2').on('solid 1'), r = await m.play('wait 0.5'), top = L.find('solid 1')[0].shapes[0].min[1]; return Math.abs(r.last.at[1] - top) < 2; });
    const fast = await level(1, { fps: 144 }), r = await fast.start.play('wait 2', { watch: { clock: 'clock' } });
    await claim('two seconds are two seconds on another screen', () => Math.abs(r.last.clock - r.ticks[0].clock - 2) < 0.05);
  };`);
  const said = [], claims = await tryOut(loadSetup('games/web-hop'), file, { log: (t) => said.push(t) });
  assert.deepEqual(claims.map((c) => c.proof), [null, null, true, false, null, true, true], said.join('\n'));
  assert.match(claims[0].error, /not like/); assert.match(claims[1].error, /no object called/);
  assert.match(said[2], /^PROVEN/); assert.match(said[4], /^MEASURED/);
});

test('places in a report are the coordinates of the game', () => {
  assert.equal(ownPlaces('The flame around x 10.5, y -2.0, z 0.0 hurts, near x 1, y 2, z 0.', { unit: 32, down: true }), 'The flame around x 336, y 64 hurts, near x 32, y -64.');
  assert.equal(ownPlaces('at x 1.0, y 2.0, z -3.0', { unit: 2 }), 'at x 2.0, y 4.0, z -6.0');
  assert.equal(ownPlaces('at x 1.0, y 2.0, z -3.0', { unit: 1 }), 'at x 1.0, y 2.0, z -3.0');
});

// The same things have to work in every engine.
const GAMES = {
  web: { setup: 'games/web-hop', skip: false, watch: { x: 'player.x', wrong: 'nothing.at.all' }, set: { lives: 2 }, call: 'die()', lives: 'lives' },
  godot: { setup: 'games/godot-hop', skip: missing(() => findGodot()), watch: { x: 'player.global_position.x', wrong: '@Nobody@.position' }, set: { 'Game.lives': 2 }, call: 'player.hurt()', lives: 'Game.lives' },
  unity: { setup: 'games/unity-hop', skip: missing(() => findUnity('games/unity-hop')), watch: { x: 'player.transform.position.x', wrong: '@Nobody@.name' }, set: { 'GameManager.Instance.lives': 2 }, call: null, lives: 'GameManager.Instance.lives' },
};
for (const [name, g] of Object.entries(GAMES)) {
  test(`${name}: describe, watch, place, change and carry on`, { skip: g.skip }, async () => {
    const L = await openLevel(loadSetup(g.setup), '1');
    try {
      assert.equal(L.objects.filter((o) => o.player).length, 1);
      assert.ok(L.objects.some((o) => o.shapes?.length && !o.player));
      const r = await L.start.play('right 0.5', { watch: { ...g.watch, lives: g.lives } });
      assert.equal(r.ticks.length, Math.round(0.5 * L.tps));
      assert.ok(r.last.x > r.ticks[0].x, `${r.ticks[0].x} -> ${r.last.x}`);
      assert.match(String(r.last.wrong), /^\?\?/);
      assert.deepEqual(r.errors, []);
      // Going on from the end is the same as playing it all at once.
      const more = await r.end.play('wait 0.3'), whole = await L.start.play('right 0.5, wait 0.3');
      assert.deepEqual(more.last.at, whole.last.at);
      assert.equal(more.ticks.length, Math.round(0.3 * L.tps));
      // Put the player up in the air and change a value.
      const at = (await L.start.play('wait 1')).last.at, up = L.down ? -1.5 * L.unit : 1.5 * L.unit, fall = L.start.place([at[0], at[1] + up, ...at.slice(2)]).set(g.set), f = await fall.play('wait 1', { watch: { lives: g.lives } });
      assert.ok(Math.abs(f.ticks[0].at[1] - at[1] - up) < 0.3 * L.unit, `${f.ticks[0].at} from ${at}`);
      assert.ok(Math.abs(f.last.at[1] - at[1]) < 0.2 * L.unit, `${f.last.at} from ${at}`);
      assert.equal(f.last.lives, 2);
      assert.ok(fall.byHand && !L.start.byHand);
      await assert.rejects(L.start.set({ 'no.such.thing': 1 }).play('wait 1t'), /experiment itself/);
      if (g.call) { const d = await L.start.call(g.call).play('wait 0.5', { watch: { lives: g.lives } }); assert.ok(d.changes('lives').length, JSON.stringify(d.changes('lives'))); }
    } finally { L.close(); }
  });
}

test('godot: gamepads, parts of a value, engine classes, chance and another number of steps per second', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'pad');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const project = path.join(dir, 'project.godot'), text = fs.readFileSync(project, 'utf8');
  fs.writeFileSync(project, text.replace(/(jump=\{[\s\S]*?"events": \[)/, '$1Object(InputEventJoypadButton,"resource_local_to_scene":false,"resource_name":"","device":-1,"button_index":0,"pressure":0.0,"pressed":true,"script":null), '));
  fs.writeFileSync(path.join(dir, 'scripts', 'mover.gd'), fs.readFileSync(path.join(dir, 'scripts', 'mover.gd'), 'utf8') + '\nvar luck := roll()\nvar more := roll()\nfunc roll() -> int:\n	var dice := RandomNumberGenerator.new()\n	return dice.randi_range(0, 1000000)\n');
  const run = async (more, work) => { fs.writeFileSync(path.join(dir, 'gremlin.json'), JSON.stringify({ engine: 'godot', levels: ['res://scenes/level1.tscn'], ...more })); const L = await openLevel(loadSetup(dir), '1'); try { return await work(L); } finally { L.close(); } };
  await run({}, async (L) => {
    const top = async (b) => Math.max(...(await L.start.play(`wait 0.3, ${b} 0.2, wait 0.6`)).ticks.map((t) => t.at[1]));
    assert.ok(await top('joy:0') > await top('joy:3') + 1);
    const r = await L.start.after('wait 0.3').set({ 'player.velocity.y': 9 }).play('wait 0.4', { watch: { bus: 'AudioServer.get_bus_name(0)', a: '@Mover@.luck', b: '@Mover@.more' } });
    assert.ok(Math.max(...r.ticks.map((t) => t.at[1])) > 1, r.table(0.1));
    assert.equal(r.last.bus, 'Master'); assert.notEqual(r.last.a, r.last.b);
    assert.equal(L.tps, 60);
  });
  await run({ ticksPerSecond: 120 }, async (L) => { assert.equal(L.tps, 120); assert.ok((await L.start.play('right 0.5')).last.at[0] > 1); });
});

test('look writes a file with code, maps, oddities and things', async () => {
  const out = path.join(tmp, 'look'), r = await gremlin('look', 'games/web-hop', '--out', out), text = fs.readFileSync(path.join(out, 'look.md'), 'utf8');
  assert.equal(r.code ?? 0, 0);
  for (const part of ['# Code to read', '# Level 1', '# Level 2', '# Differences that may be mistakes', '# Every kind of thing']) assert.ok(text.includes(part), part);
  assert.match(text, /game\.js \(\d+ lines\)/);
});

test('web: reach finds a way that a player can really take', async () => {
  const L = await openLevel(loadSetup('games/web-hop'), '1');
  try {
    const { spots, finished } = await L.explore(60000), far = spots.reduce((a, b) => (b.at[0] > a.at[0] ? b : a)), m = await L.reach(far.at, { moves: 60000 });
    assert.ok(finished); assert.ok(m && !m.byHand);
    const r = await m.play('wait 1t');
    assert.ok(Math.hypot(r.last.at[0] - far.at[0], r.last.at[1] - far.at[1]) < 2 * L.unit);
    assert.equal(await L.reach([1e6, 1e6], { moves: 60000 }), null);
  } finally { L.close(); }
});
