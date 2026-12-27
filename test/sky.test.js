import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import game from '../games/sky/sky-fixed.js';
import { check, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

test('3D: copies are independent and the same moves always give the same result', () => {
  const moves = Array.from({ length: 600 }, (_, i) => game.actions[(i >> 3) * 7 % game.actions.length]);
  const play = (s) => { for (const m of moves) game.step(s, m); return s; };
  const first = game.create({ level: '2' }), copy = game.clone(first), before = JSON.stringify(copy);
  play(first);
  assert.equal(JSON.stringify(copy), before);
  assert.deepEqual(play(copy), first);
});

test('3D: finds all ten planted problems, and none in the fixed version', async () => {
  const [bad, good] = await Promise.all([check('games/sky/sky.js', path.join(tmp, 'a'), 200), check('games/sky/sky-fixed.js', path.join(tmp, 'b'), 200)]);
  assert.deepEqual(types(bad), ['bad-respawn', 'diagonal-speed', 'impossible', 'multi-hit', 'score-farm', 'skip', 'through-floor', 'trap', 'unfair-jump', 'unreachable-item']);
  assert.deepEqual(types(good), []);
});
