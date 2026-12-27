import test from 'node:test';
import assert from 'node:assert/strict';
import { gremlin } from './helpers.js';

test('mistakes get a clear message and exit code 2', async () => {
  const cases = [
    [['test', 'games/dungeon/dungeon.js', '--level', '99'], /No level "99"\. Levels: 1, 2/],
    [['test', 'games/dungeon/dungeon.js', '--runs', 'lots'], /--runs must be a whole number/],
    [['test', 'src/rng.js'], /not a Gremlin adapter.*missing: name/],
    [['show', 'games/dungeon/dungeon.js', 'nope'], /Round names look like/],
  ];
  await Promise.all(cases.map(async ([args, want]) => { const r = await gremlin(...args); assert.equal(r.code, 2, args.join(' ')); assert.match(r.stderr, want); }));
});
