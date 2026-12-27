import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../games/roguelike/roguelike.js';
import { flood } from '../src/nav.js';
import path from 'node:path';
import { check, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

// Walks 1,500 random floors and checks that each one makes sense.
test('every generated floor can be finished and every item can be reached', () => {
  for (let seed = 0; seed < 375; seed++) {
    const s = game.create({ level: 'run', seed });
    for (let floor = 1; floor <= 4; floor++) {
      const o = game.observe(s), closed = flood(game, s, o.player.x, o.player.y);
      assert.ok(closed.distTo(o.goal.x, o.goal.y) >= 0, `seed ${seed} floor ${floor}: exit`);
      const key = o.things.find((t) => t.kind === 'key'), hasDoor = game.map(s).flat().includes('door');
      assert.equal(!!key, hasDoor, `seed ${seed} floor ${floor}: key without door or the reverse`);
      if (key) {
        assert.ok(closed.distTo(key.x, key.y) >= 0, `seed ${seed} floor ${floor}: key`);
        assert.ok(o.things.some((t) => t.role === 'pickup' && closed.distTo(t.x, t.y) < 0), `seed ${seed} floor ${floor}: vault is not sealed`);
      }
      s.player.keys = 1;
      const open = flood(game, s, o.player.x, o.player.y);
      for (const t of o.things) if (t.role === 'pickup') assert.ok(open.distTo(t.x, t.y) >= 0, `seed ${seed} floor ${floor}: ${t.kind}`);
      // Step onto the exit.
      s.player.keys = 0; s.enemies = []; s.items = [];
      const from = [[0, 1, 0], [-1, 0, 1], [0, -1, 2], [1, 0, 3]].find(([dx, dy]) => game.map(s)[o.goal.y + dy][o.goal.x + dx] === 'floor');
      s.player.x = o.goal.x + from[0]; s.player.y = o.goal.y + from[1]; s.player.moveCd = 0;
      game.step(s, ['up', 'right', 'down', 'left'][from[2]]);
      assert.equal(s.floor, floor + 1);
    }
  }
});

test('gremlin reports no problems in the clean roguelike', async () => {
  assert.deepEqual(types(await check('games/roguelike/roguelike.js', path.join(tmp, 'r'), 60)), []);
});
