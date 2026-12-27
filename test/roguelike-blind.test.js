import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { check, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

test('sabotaged roguelike: still finds the eight problems it knows how to see', async () => {
  const found = types(await check('games/roguelike-blind/roguelike-blind.js', path.join(tmp, 'a'), 120));
  for (const t of ['bad-heal', 'boss-skipped', 'crash', 'lost-key', 'no-warning', 'quick-exit', 'repeat-offer', 'wrong-price']) assert.ok(found.includes(t), `missing ${t}, got ${found}`);
});
