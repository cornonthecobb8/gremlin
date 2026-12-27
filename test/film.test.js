import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gremlin, tempDir } from './helpers.js';
import { legs } from './fixtures/legs.js';
import { blank, cut, decode, encode, resize, sheet, write } from '../src/probe/picture.js';
import { apart } from '../src/space/looks.js';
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
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'album', 'pictures')).sort(), ['character-1', 'character-2', 'start', 'things', 'way-1', 'way-2'].map((n) => `level-1-${n}.png`));
});

test('godot: notices a running animation that stops, and a character that does not look normal again', { skip: missing(findGodot) }, async () => {
  const find = async (name, ...mistakes) => { const r = await gremlin('test', legs(path.join(tmp, name), mistakes), '--level', '1', '--out', path.join(tmp, `${name}-report`), '--json'); if (r.code === 2) throw new Error(r.stderr); return JSON.parse(r.stdout).findings.map((f) => f.type).sort(); };
  const [fine, bad] = await Promise.all([find('legs-fine'), find('legs-bad', 'walk', 'die')]);
  assert.deepEqual(fine, []);
  assert.deepEqual(bad, ['frozen-animation', 'stuck-look']);
});
