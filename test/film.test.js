import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gremlin, tempDir } from './helpers.js';
import { legs } from './fixtures/legs.js';
import { blank, cut, decode, encode, resize, sheet, write } from '../src/probe/picture.js';
import { apart } from '../src/space/looks.js';
import { below, sights } from '../src/probe/sights.js';
import { openLevel } from '../src/probe/level.js';
import { loadSetup } from '../src/engines/index.js';
import { findGodot } from '../src/engines/godot/launch.js';
import { findUnity } from '../src/engines/unity/launch.js';
import { findBrowser } from '../src/engines/web/develop.js';

const tmp = tempDir(test), missing = (find) => { try { find(); return false; } catch (e) { return e.message; } };
const at = (p, x, y) => [...p.px.subarray((Math.round(y) * p.w + Math.round(x)) * 3, (Math.round(y) * p.w + Math.round(x)) * 3 + 3)];

test('pictures: a PNG file can be written and read back, cut, made smaller and put on a sheet', () => {
  const p = blank(40, 30, [10, 20, 30]);
  for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) p.px.set([250, 100, 0], (y * 40 + x) * 3);
  const back = decode(encode(p));
  assert.deepEqual([back.w, back.h, Buffer.compare(back.px, p.px)], [40, 30, 0]);
  assert.deepEqual(at(cut(p, 10, 10, 5, 5), 2, 2), [250, 100, 0]);
  assert.deepEqual(at(cut(p, -5, -5, 10, 10), 1, 1), [24, 24, 28]);                    // outside of the picture
  assert.deepEqual(at(resize(p, 4, 3), 1, 1), [250, 100, 0]);
  const s = sheet([{ picture: p, label: 'one' }, { picture: p, label: 'two' }], { title: 'Both', columns: 2 });
  assert.ok(s.w > 80 && s.h > 50);
  const t = blank(60, 20); write(t, 'A', 0, 0, 2);
  assert.ok(at(t, 0, 4).every((v) => v === 255) && at(t, 40, 4).every((v) => v < 30));
});

test('looks: which way a character faces does not matter, another pose or picture does', () => {
  const a = { numbers: [1, 0.5], words: 'x idle' };
  assert.equal(apart(a, { numbers: [1, 0.5], words: 'x idle' }), 0);
  assert.ok(apart(a, { numbers: [1, 0.9], words: 'x idle' }) > 0.3);
  assert.ok(apart(a, { numbers: [1, 0.5], words: '- idle' }) > 1);
});

test('sights: settings that only show from some distance, particles that stick, and scenery in the air', () => {
  const box = (min, max, more) => ({ type: 'Mesh', min, max, ...more }), thing = (path, more) => ({ path, name: path.split('/').pop(), at: [0, 0, 0], ...more });
  const floor = thing('Floor', { shapes: [box([-5, -1, -5], [5, 0, 5])] }), me = thing('Player', { player: true, body: 'CharacterBody3D' }), say = (...objects) => sights({ name: '1', unit: 1, far: 10, objects: [floor, me, ...objects] });
  assert.deepEqual(say(thing('Eye', { current: true, eye: [0.05, 4000] }), thing('Sun', { shadow: 100 }), thing('Cloud', { looks: [box([0, 5, 0], [1, 6, 1], { fade: [2, 3] })] }), thing('Tree', { looks: [box([2, 0, 2], [3, 2, 3])] }), thing('Smoke', { sticky: true })), []);
  const bad = say(thing('Eye', { current: true, eye: [4, 15] }), thing('Sun', { shadow: 12 }), thing('Cloud', { looks: [box([0, 5, 0], [1, 6, 1], { fade: [2, 30] })] }), thing('Cloud2', { looks: [box([0, 5, 0], [1, 6, 1], { fade: [2, 30] })] }), thing('Coin', { scripts: [{}], looks: [box([0, 1, 0], [1, 2, 1], { through: true })] }), thing('Tree', { looks: [box([2, 0.3, 2], [3, 2, 3])] }), thing('Player/Dust', { sticky: true }));
  assert.deepEqual(bad.map((t) => /^"(.*?)"/.exec(t)[1]), ['Eye', 'Eye', 'Sun', 'Cloud', 'Coin', 'Player/Dust', 'Tree']);
  assert.equal(below([floor, me], [0, 3, 0]).top, 0);
  assert.equal(below([floor, me], [9, 3, 0]), null);
});

test('godot: looks from somewhere else without the game noticing, finds the buttons of the camera, and names of empty things', { skip: missing(findGodot) }, async () => {
  const dir = path.join(tmp, 'eye');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const script = path.join(dir, 'scripts', 'player.gd'), code = fs.readFileSync(script, 'utf8').replaceAll('\r\n', '\n');
  fs.writeFileSync(script, `${code.trimEnd()}\n\nfunc _process(delta: float) -> void:\n\tvar eye := get_viewport().get_camera_3d()\n\tif eye and Input.is_key_pressed(KEY_Q): eye.position.y += delta * 3.0\n\tif Input.is_key_pressed(KEY_K): pass\n`);
  const scene = path.join(dir, 'scenes', 'level1.tscn');
  fs.writeFileSync(scene, `${fs.readFileSync(scene, 'utf8').trimEnd()}\n\n[node name="Camp" type="Node3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 3, 7, 2)\n\n[node name="CampFire" type="Node3D" parent="Camp"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0)\n`);
  const L = await openLevel(loadSetup(dir), '1', { out: path.join(tmp, 'eye-out') });
  try {
    const [a] = await L.start.shots('wait 0.5', 1), [b] = await L.start.shots('wait 0.5', 1, { view: { turn: 180, zoom: 0.5 } }), [c] = await L.start.shots('wait 0.5', 1);
    assert.equal(Buffer.compare(a.picture.px, c.picture.px), 0); // (the camera is back)
    assert.notEqual(Buffer.compare(a.picture.px, b.picture.px), 0);
    assert.ok(Math.abs(b.feet[1] - b.head[1]) > 1.5 * Math.abs(a.feet[1] - a.head[1]));
    const p = at(b.picture, (b.feet[0] + b.head[0]) / 2, (b.feet[1] + b.head[1]) / 2);
    assert.ok(p[0] > p[1] * 1.15 && p[0] > p[2] * 1.3, `the middle of the player is ${p}`);
    assert.deepEqual(await L.cameraButtons(), ['key:Q']);
    const r = await L.place('Camp').play('wait 1t', { watch: { speed: 'player.velocity.y' } });
    assert.ok(Math.abs(r.last.at[0] - 3) < 0.1, `${r.last.at}`);
    assert.match(r.table(), /speed -?\d/);
  } finally { L.close(); }
});

// The player has one color in each example. It has to be where the bridge says the player is, and nothing else about the game may change.
for (const [engine, dir, skip, [r, g, b]] of [['web', 'games/web-hop', missing(findBrowser), [232, 93, 42]], ['godot', 'games/godot-hop', missing(findGodot), [242, 115, 77]], ['unity', 'games/unity-hop', missing(() => findUnity('games/unity-hop')), [242, 115, 77]]]) {
  test(`${engine}: pictures show the player where the player is, and taking them changes nothing`, { skip }, async () => {
    const out = path.join(tmp, engine), L = await openLevel(loadSetup(dir), '1', { out });
    try {
      const buttons = 'wait 0.3, right 0.3, right+jump 0.3', shots = await L.start.shots(buttons, 4), r_ = await L.start.play(buttons);
      assert.equal(shots.length, 4);
      for (const s of shots) {
        assert.deepEqual(s.at, r_.ticks[s.tick - 1].at);
        const c = at(s.picture, (s.feet[0] + s.head[0]) / 2, (s.feet[1] + s.head[1]) / 2), sky = at(s.picture, s.picture.w - 5, 5);
        assert.ok(c[0] > c[1] * 1.15 && c[0] > c[2] * 1.3, `${engine}: the middle of the player is ${c}, not like ${[r, g, b]}`); // (light changes it a little)
        assert.notDeepEqual(c, sky);
      }
      const { file } = await L.start.film('right 0.4', { every: 0.1, close: true });
      assert.ok(decode(fs.readFileSync(file)).w > 300);
    } finally { L.close(); }
  });
}

test('web: an album shows the start, the character, all things and the way', { skip: missing(findBrowser) }, async () => {
  const r = await gremlin('film', 'games/web-hop', '--level', '1', '--out', path.join(tmp, 'album'));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'album', 'pictures')).sort(), ['character-1', 'character-2', 'numbers', 'start', 'things', 'touch-1', 'way-1', 'way-2'].map((n) => `level-1-${n}.png`));
});

test('godot: notices a running animation that stops, and a character that does not look normal again', { skip: missing(findGodot) }, async () => {
  const find = async (name, ...mistakes) => { const r = await gremlin('test', legs(path.join(tmp, name), mistakes), '--level', '1', '--out', path.join(tmp, `${name}-report`), '--json'); if (r.code === 2) throw new Error(r.stderr); return JSON.parse(r.stdout).findings.map((f) => f.type).sort(); };
  const [fine, bad] = await Promise.all([find('legs-fine'), find('legs-bad', 'walk', 'die')]);
  assert.deepEqual(fine, []);
  assert.deepEqual(bad, ['frozen-animation', 'stuck-look']);
});
