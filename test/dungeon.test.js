import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { check, gremlin, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

test('dungeon: finds all ten problems, and none in the fixed version', async () => {
  const [bad, good] = await Promise.all([check('games/dungeon/dungeon.js', path.join(tmp, 'a')), check('games/dungeon/dungeon-fixed.js', path.join(tmp, 'b'))]);
  assert.equal(bad.code, 1);
  assert.deepEqual(types(bad), ['boss-skipped', 'crash', 'dead-time', 'impossible', 'no-warning', 'one-best-choice', 'out-of-bounds', 'score-farm', 'trap', 'useless-item']);
  assert.equal(good.code, 0);
  assert.deepEqual(types(good), []);
  const cmp = await gremlin('compare', path.join(tmp, 'a', 'report.json'), path.join(tmp, 'b', 'report.json'));
  assert.match(cmp.stdout, /Fixed: 10/);
  assert.match(cmp.stdout, /New: none/);
});
