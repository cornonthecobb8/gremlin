import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { gremlin, tempDir } from './helpers.js';
import { match } from '../src/space/twin.js';

const tmp = tempDir(test);
const compare = async (...args) => { const r = await gremlin('compare', ...args, '--json'); if (r.code === 2) throw new Error(r.stderr); return { code: r.code, ...JSON.parse(r.stdout) }; };
const copyWeb = (name, changes = []) => {
  const dir = path.join(tmp, name);
  fs.cpSync('games/web-hop', dir, { recursive: true });
  for (const [file, from, to] of changes) { const p = path.join(dir, file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replace(from, () => to)); }
  return dir;
};

test('compare: a game plays exactly like itself, in JavaScript and as a web page', async () => {
  const [a, b] = await Promise.all([compare('games/sky/sky.js', 'games/sky/sky.js', '--level', '1', '--out', path.join(tmp, 'a')), compare('games/web-hop', copyWeb('same'), '--out', path.join(tmp, 'b'))]);
  for (const r of [a, b]) {
    assert.equal(r.code, 0);
    for (const l of r.levels) { assert.ok(l.count.runs > 100); assert.equal(l.count.same, l.count.runs); assert.deepEqual([l.lines, l.notes], [[], []]); }
  }
});

test('compare: says what a change does to the player, and where it does nothing', async () => {
  // A lower jump, and a coin that is somewhere else in level 2.
  const lower = copyWeb('lower', [['game.js', 'JUMP = 560', 'JUMP = 500']]), r = await compare('games/web-hop', lower, '--level', '1', '--out', path.join(tmp, 'c')), [l] = r.levels;
  assert.equal(r.code, 1);
  assert.ok(l.notes.some((n) => /^jumping: \S+ -> \S+ m high/.test(n)), l.notes.join());
  assert.ok(l.lines.some((q) => q.kind === 'lost' || q.kind === 'gained'));
  for (const q of l.lines.filter((o) => o.buttons)) assert.match(q.buttons, /^\S.* \d+t/);
  // The buttons in the answer can be tried as they are.
  const { openLevel } = await import('../src/probe/level.js'), { loadSetup } = await import('../src/engines/index.js'), first = l.lines.find((q) => q.kind !== 'path' && q.buttons), last = [];
  for (const dir of ['games/web-hop', lower]) { const L = await openLevel(loadSetup(dir), '1'); last.push((await L.start.play(first.buttons)).ticks.map((t) => t.at?.join())); L.close(); }
  assert.notDeepEqual(last[0], last[1]);
});

test('compare: finds the version before a change in git, and leaves the project alone', async () => {
  const repo = path.join(tmp, 'repo'), git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  fs.cpSync('games/web-hop', path.join(repo, 'my game'), { recursive: true });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'first');
  const file = path.join(repo, 'my game', 'game.js'), before = fs.readFileSync(file, 'utf8');
  assert.equal((await compare(path.join(repo, 'my game'), '--since', 'HEAD', '--level', '1', '--out', path.join(tmp, 'd'))).code, 0);
  fs.writeFileSync(file, before.replace('RUN = 220', 'RUN = 260'));
  const r = await compare(path.join(repo, 'my game'), '--since', 'HEAD', '--level', '1', '--out', path.join(tmp, 'e'));
  assert.equal(r.code, 1);
  assert.ok(r.levels[0].notes.some((n) => n.startsWith('running')), r.levels[0].notes.join());
  assert.match(git('status', '--short'), /^ M "?my game\/game\.js"?\s*$/);
  const wrong = await gremlin('compare', path.join(repo, 'my game'), '--since', 'nothing-like-it', '--out', path.join(tmp, 'f'));
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /git says/);
});

test('compare: an error is only new if the version before never had it', async () => {
  const always = ['game.js', 'c.taken = true;', "c.taken = true; setTimeout(() => {}, 0); if (level.coins.indexOf(c) === 0) level.missing.push(c);"], sometimes = ['game.js', 'function update(', 'function update('];
  const a = copyWeb('error-a', [always]), b = copyWeb('error-b', [always, sometimes, ['game.js', 'JUMP = 560', 'JUMP = 540']]);
  const errors = (r) => r.levels[0].lines.filter((l) => l.title.includes('reports an error')).map((l) => [l.kind, l.title]);
  const [both, one] = await Promise.all([compare(a, b, '--level', '1', '--out', path.join(tmp, 'g')), compare('games/web-hop', a, '--level', '1', '--out', path.join(tmp, 'h'))]);
  assert.deepEqual(errors(both), []);
  assert.equal(errors(one).length, 1);
  assert.match(errors(one)[0].join(), /^lost,New: .*undefined/);
});

test('compare: recognizes things that have another number, name or place', () => {
  const box = (id, key, x, kind = 'ground') => ({ id, key, kind, x, y: 0, z: 0, w: 1, h: 1, d: 1 }), key = (q) => q.key;
  const { to, gone } = match([box(1, 'new', 50, 'wall'), box(2, 'A', 0), box(3, 'C2', 9), box(4, 'B', 6)], [box(1, 'A', 0), box(2, 'B', 5), box(3, 'C', 9), box(4, 'D', 20, 'door')], key);
  assert.deepEqual([...to].sort(), [[2, 1], [3, 3], [4, 2]]);
  assert.deepEqual(gone.map((q) => q.id), [4]);
});
