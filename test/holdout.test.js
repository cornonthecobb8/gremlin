import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { check, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

test('holdout: finds its ten problems, and none in the clean version', async () => {
  const [bad, good] = await Promise.all([check('games/holdout/holdout.js', path.join(tmp, 'c')), check('games/holdout/holdout-clean.js', path.join(tmp, 'd'))]);
  assert.deepEqual(types(bad), ['harmful-item', 'impossible', 'impossible', 'lockout', 'outhealed', 'over-max-health', 'score-farm', 'through-walls', 'unreachable-item', 'useless-item']);
  assert.deepEqual(types(good), []);
});
