import test from 'node:test';
import assert from 'node:assert/strict';
import broken from '../games/dungeon/dungeon.js';
import fixed from '../games/dungeon/dungeon-fixed.js';
import { playRound, replay, BOTS } from '../src/run.js';

test('every level is a rectangle with a player and an exit', () => {
  for (const g of [broken, fixed]) for (const level of g.levels) {
    const s = g.create({ level, seed: 1 });
    assert.equal(new Set(s.grid.map((r) => r.length)).size, 1, `${g.name} level ${level}`);
    assert.ok(s.goal && s.player.x > 0, `${g.name} level ${level}`);
  }
});

test('the same round always plays out the same way', () => {
  for (const level of broken.levels) for (const bot of Object.keys(BOTS)) {
    const a = playRound(broken, { level, bot, index: 7 }), b = playRound(broken, { level, bot, index: 7 });
    assert.deepEqual(a.record, b.record);
    assert.deepEqual(a.actions, b.actions);
  }
});

test('a replay ends exactly where the round ended', () => {
  for (const level of fixed.levels) {
    const { record, actions, state } = playRound(fixed, { level, bot: 'reckless', index: 3 });
    assert.deepEqual(replay(fixed, record, actions).state, state);
  }
});

test('a dud round matches the real one until the pickup', () => {
  const a = playRound(fixed, { level: '2', bot: 'reckless', index: 1, gear: 'shield' });
  const b = playRound(fixed, { level: '2', bot: 'reckless', index: 1, gear: 'shield', dud: true });
  assert.ok(a.record.gotGear && b.record.gotGear);
  assert.ok(a.state.player.shield && !b.state.player.shield);
  assert.deepEqual(a.actions.slice(0, 4), b.actions.slice(0, 4));
});
