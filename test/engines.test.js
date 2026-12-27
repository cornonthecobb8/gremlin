import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buttonsFor, loadSetup } from '../src/engines/index.js';
import { shareCopy, stateOf, withLock } from '../src/engines/lock.js';
import { findGodot, guessKeys, ownScript } from '../src/engines/godot/launch.js';
import { findUnity, guessKeys as unityKeys, ownCoroutines, sourceOf } from '../src/engines/unity/launch.js';
import { crosses } from '../src/space/fair.js';
import { makeRng } from '../src/rng.js';
import { check, gremlin, tempDir, types } from './helpers.js';

const tmp = tempDir(test);

test('godot: scripts in the private copy use Gremlin\'s timers, tweens and shelf', () => {
  const cases = {
    'await get_tree().create_timer(0.5).timeout': 'await GremlinTimers.make(get_tree(), 0.5).timeout',
    'var t := create_tween().set_loops()': 'var t := GremlinTimers.tween(self).set_loops()',
    'coin.queue_free()': 'GremlinTimers.gone(coin)',
    '	queue_free()': '	GremlinTimers.gone(self)',
    'tween.tween_callback(queue_free)': 'tween.tween_callback(GremlinTimers.gone.bind(self))',
    'if is_instance_valid(target):': 'if GremlinTimers.valid(target):',
    'call_deferred("queue_free")': 'call_deferred("queue_free")',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(ownScript(from), to);
});

test('godot: buttons are guessed from the names in the project', () => {
  const project = (...names) => { const dir = fs.mkdtempSync(path.join(tmp, 'p-')); fs.writeFileSync(path.join(dir, 'project.godot'), `[input]\n\n${names.map((n) => `${n}={\n"events": []\n}\n`).join('')}\n[physics]\n`); return dir; };
  assert.deepEqual(guessKeys(project('move_left', 'move_right', 'jump', 'climb_up', 'climb_down')), { left: 'move_left', right: 'move_right', up: 'climb_up', down: 'climb_down', jump: 'jump' });
  assert.deepEqual(guessKeys(project('move_forward', 'move_back', 'move_left', 'move_right', 'p_jump')), { left: 'move_left', right: 'move_right', up: 'move_forward', down: 'move_back', jump: 'p_jump' });
  assert.equal(guessKeys(project()).left, 'ui_left');
  assert.deepEqual(guessKeys(project('move_left', 'move_right', 'jump', 'dash', 'pause', 'restart')).extra, ['dash']);
});

test('unity: errors name the file and the line', () => {
  const at = sourceOf('games/unity-hop'), text = fs.readFileSync('games/unity-hop/Assets/Scripts/GameManager.cs', 'utf8'), name = /void (\w+)\(/.exec(text), line = text.slice(0, name.index).split('\n').length;
  assert.equal(at(`GameManager.${name[1]} () (at <65b660cdb5bf485cac46672e51d5874e>:0)`), `${name[1]} in Assets/Scripts/GameManager.cs:${line}`);
  assert.equal(at('Elsewhere.Run () (at <65b660cdb5bf485cac46672e51d5874e>:0)'), 'Elsewhere.Run () (at <65b660cdb5bf485cac46672e51d5874e>:0)');
});

test('unity: buttons are guessed from the keys in the scripts', () => {
  const project = (code) => { const dir = fs.mkdtempSync(path.join(tmp, 'u-')); fs.mkdirSync(path.join(dir, 'Assets')); fs.writeFileSync(path.join(dir, 'Assets', 'Game.cs'), code); return unityKeys(dir); };
  assert.deepEqual(project('if (Input.GetKeyDown(KeyCode.LeftShift)) Dash();'), { left: 'a', right: 'd', up: 'w', down: 's', jump: 'space', extra: ['leftshift'] });
  assert.equal(project('if (Input.GetKeyDown(KeyCode.P) || Input.GetKeyDown(KeyCode.Escape)) Time.timeScale = 0f;').pause, 'p');
  assert.equal(project('if (Keyboard.current.escapeKey.wasPressedThisFrame) { Time.timeScale = 0; }').pause, 'escape');
  assert.equal(project('if (Input.GetKeyDown(KeyCode.Escape)) Application.Quit();').pause, undefined);
});

test('unity: event methods that wait become coroutines Gremlin can follow', () => {
  assert.equal(ownCoroutines('    private IEnumerator OnTriggerEnter2D(Collider2D other)'),
    '    private void OnTriggerEnter2D(Collider2D other) { StartCoroutine(GremlinOnTriggerEnter2D(other)); } IEnumerator GremlinOnTriggerEnter2D(Collider2D other)');
  assert.equal(ownCoroutines('    IEnumerator Fade()'), '    IEnumerator Fade()');
});

test('a side-on game only gets the buttons it has', () => {
  assert.deepEqual(Object.keys(buttonsFor({ left: 'l', right: 'r', jump: 'j', extra: ['dash'] })), ['wait', 'e', 'w', 'jump', 'e+jump', 'w+jump', 'dash', 'e+dash', 'w+dash', 'both']); // left and right together, only for single checks
  assert.deepEqual(Object.keys(buttonsFor({ left: 'l', right: 'r', jump: 'j' })), ['wait', 'e', 'w', 'jump', 'e+jump', 'w+jump', 'both']);
  assert.deepEqual(buttonsFor({ left: 'l', right: 'r', pause: 'p' }).pause, ['p']);
});

test('only one test at a time prepares a project, and a lock left by a crash does not block it', () => {
  const copy = path.join(tmp, 'copy');
  fs.writeFileSync(`${copy}.lock`, '999999999');
  assert.equal(withLock(copy, () => {}, () => fs.existsSync(`${copy}.lock`)), true);
  assert.throws(() => withLock(copy, () => {}, () => { throw new Error('oops'); }), /oops/);
  assert.equal(fs.existsSync(`${copy}.lock`), false);
});

test('a copy that another test is playing is left alone', () => {
  const base = path.join(tmp, 'shared'), made = [], get = (state) => shareCopy(base, state, () => {}, (copy) => { made.push(path.basename(copy)); return copy; });
  assert.equal(get('one'), base);
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)']);
  try {
    fs.writeFileSync(path.join(`${base}.users`, String(other.pid)), '');
    assert.equal(get('one'), base);         // nothing changed, so it can be shared
    assert.equal(get('two'), `${base}-2`); // the project was edited meanwhile
    let tries = 0;
    const busy = shareCopy(path.join(tmp, 'busy'), 'one', () => {}, (copy) => { if (++tries === 1) throw Object.assign(new Error('in use'), { code: 'EPERM' }); return copy; });
    assert.equal(busy, path.join(tmp, 'busy-2')); // something else has the first one open
  } finally { other.kill(); }
  assert.notEqual(stateOf([tmp]), stateOf([path.join(tmp, 'nothing')]));
});

const missing = (find) => { try { find(); return false; } catch (e) { return e.message; } };
for (const [name, setup, find] of [
  ['godot', 'games/godot-hop/gremlin.json', () => findGodot()],
  ['unity', 'games/unity-hop/gremlin.json', () => findUnity('games/unity-hop')],
]) {
  const skip = missing(find);
  test(`${name}: going back to a saved moment gives exactly the same game`, { skip }, async () => {
    const d = await loadSetup(setup).open('1');
    try {
      const n = d.info.actions.length, plan = Array.from({ length: 240 }, (_, i) => (i >> 4) * 7 % n), at = [1, 17, 60, 111, 150, 200];
      const all = await d.run(0, plan, { save: new Set(at) }), brief = (t) => [t.x, t.y, t.z, t.on, t.hp, t.left, t.off];
      for (const [t, id] of [...all.saved].reverse()) {
        const again = await d.run(id, plan.slice(t));
        assert.deepEqual(again.ticks.map(brief), all.ticks.slice(t).map(brief), `from tick ${t}`);
      }
      assert.ok(all.saved.size > 3);
    } finally { d.close(); }
  });
  test(`${name}: several searches can share one running game`, { skip }, async () => {
    const d = await loadSetup(setup).open('1');
    try {
      const plans = Array.from({ length: 12 }, (_, i) => Array(20 + i * 7).fill(i % d.info.actions.length)), brief = (r) => r.ticks.map((t) => [t.x, t.y, t.z]);
      const alone = [];
      for (const p of plans) alone.push(brief(await d.run(0, p)));
      assert.deepEqual((await Promise.all(plans.map((p) => d.run(0, p)))).map(brief), alone);
    } finally { d.close(); }
  });
  test(`${name}: finishes the example game and finds nothing wrong with it`, { skip }, async () => {
    const r = await check(setup, path.join(tmp, name), 200);
    assert.deepEqual(types(r), []);
    assert.ok(JSON.parse(r.stdout).summary.every((s) => s.won));
  });
}

// Things that are made and thrown away while playing, luck, animations, timers, groups: going back has to undo all of it.
const sameEverywhere = async (setup, level, seed) => {
  const d = await loadSetup(setup).open(level), rng = makeRng(seed);
  try {
    let saved = 0;
    for (let round = 0; round < 4; round++) {
      const acts = [], at = new Set();
      while (acts.length < 480) { const m = rng.pick(d.info.moves); acts.push(...Array(5 + rng.int(40)).fill(rng.next() < 0.3 ? m.jump : m.i)); }
      for (let t = 15; t < 400; t += 17 + rng.int(20)) at.add(t);
      const all = await d.run(0, acts, { save: at, film: true }), brief = ({ film: { eye, ...film }, ...t }) => JSON.stringify([t.on, t.hp, t.left, t.off, film]);
      for (const [t, id] of [...all.saved].sort(() => rng.next() - 0.5)) {
        const again = await d.run(id, acts.slice(t, t + 80), { film: true });
        again.ticks.forEach((q, i) => {
          const p = all.ticks[t + i], when = `round ${round}, ${i} ticks after the moment saved at ${t}`;
          assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.002, when);
          assert.equal(brief(q), brief(p), when);
        });
        saved += !d.loose.has(id);
      }
    }
    return { saved, slow: d.loose.size };
  } finally { d.close(); }
};

test('godot: moments with things that were made while playing can be saved', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'rain');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  for (const f of fs.readdirSync('test/fixtures/godot-rain')) fs.copyFileSync(path.join('test/fixtures/godot-rain', f), path.join(dir, f.endsWith('.gd') ? 'scripts' : 'scenes', f));
  fs.writeFileSync(path.join(dir, 'gremlin.json'), JSON.stringify({ engine: 'godot', levels: ['res://scenes/rain.tscn'] }));
  const { saved, slow } = await sameEverywhere(path.join(dir, 'gremlin.json'), '1', 'rain');
  assert.ok(saved > slow * 3, `${saved} saved, ${slow} only by playing up to there again`);
});

test('unity: moments with things that were made while playing can be saved', { skip: missing(() => findUnity('test/fixtures/unity-rain')) }, async () => {
  const { saved, slow } = await sameEverywhere('test/fixtures/unity-rain/gremlin.json', '1', 'rain');
  assert.ok(saved > slow * 3, `${saved} saved, ${slow} only by playing up to there again`);
});

test('godot: finds problems planted in a copy of the example', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'sabotaged');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const change = (file, from, to) => { const p = path.join(dir, 'scripts', file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replace(from, () => to)); };
  change('player.gd', 'velocity.x = input.x * speed', 'velocity.x = input.x * speed * (0.7 if input.x < 0.0 else 1.0)');
  change('player.gd', 'Game.lives -= 1', 'pass');
  change('pickup.gd', 'body.spawn = global_position', 'pass');
  change('pickup.gd', 'body.hurt()', 'pass');
  const r = await gremlin('test', path.join(dir, 'gremlin.json'), '--level', '1', '--out', path.join(tmp, 'sabotaged-report'), '--json');
  assert.deepEqual(types(r).sort(), ['dead-checkpoint', 'free-death', 'harmless', 'uneven-speed']);
});

test('godot: uses other buttons, such as a dash that is needed to finish', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'dash');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const change = (file, list) => { const p = path.join(dir, file); let text = fs.readFileSync(p, 'utf8'); for (const [from, to] of list) { assert.ok(text.includes(from), from); text = text.replaceAll(from, () => to); } fs.writeFileSync(p, text); };
  change('scripts/player.gd', [['var coyote := 0.0', 'var coyote := 0.0\nvar dash := 0.0\nvar can_dash := true'], ['	move_and_slide()', '	if is_on_floor(): can_dash = true\n	if Input.is_action_just_pressed("dash") and can_dash and input != Vector2.ZERO:\n		dash = 0.2\n		can_dash = false\n	if dash > 0.0:\n		dash -= delta\n		velocity = Vector3(input.x, 0, input.y).normalized() * 18.0\n	move_and_slide()']]);
  const text = fs.readFileSync(path.join(dir, 'project.godot'), 'utf8'), left = /move_left=\{[\s\S]*?\n\}\n/.exec(text)[0];
  fs.writeFileSync(path.join(dir, 'project.godot'), text.replace(left, () => left + left.replace('move_left', 'dash').replace(':65,', ':75,')));
  change('scenes/level1.tscn', [['11.5, 1, -24.5', '11.5, 1, -30.5'], ['11.5, 2.5, -24.5', '11.5, 2.5, -30.5']]);
  const r = await gremlin('test', path.join(dir, 'gremlin.json'), '--level', '1', '--out', path.join(tmp, 'dash-report'), '--json'), report = JSON.parse(r.stdout);
  assert.ok(report.summary[0].won);
  assert.deepEqual(types(r), []);
  change('scripts/player.gd', [['		can_dash = false\n', '']]);
  assert.deepEqual(types(await gremlin('test', path.join(dir, 'gremlin.json'), '--level', '1', '--out', path.join(tmp, 'dash-report'), '--json')), ['endless-dash']);
});

test('godot: finds broken habits and things that are left over', { skip: missing(() => findGodot()) }, async () => {
  const copy = (name, list) => {
    const dir = path.join(tmp, name);
    fs.cpSync('games/godot-hop', dir, { recursive: true });
    for (const [file, from, to] of list) { const p = path.join(dir, file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replaceAll(from, () => to)); }
    return dir;
  };
  const run = (dir, ...more) => gremlin('test', path.join(dir, 'gremlin.json'), ...more, '--out', `${dir}-report`, '--json');
  const first = copy('habits', [
    ['scripts/player.gd', 'func _physics_process(delta: float) -> void:', 'func _ready() -> void:\n\tplatform_floor_layers = 0\n\nfunc _physics_process(delta: float) -> void:'],
    ['scripts/player.gd', 'coyote = 0.1', 'coyote = 0.0 if global_position.z < -22.1 and global_position.z > -26.9 else 0.1'],
    ['scripts/player.gd', 'if safe <= 0.0:\n\t\tdie()', 'if safe <= 0.0:\n\t\tsafe = 1.0\n\t\tGame.lives -= 1\n\t\tif Game.lives <= 0:\n\t\t\tGame.out_of_lives()'],
    ['scenes/level1.tscn', '11.5, 2.4, -20', '11.5, 1.0, -13.5'],
    ['scripts/game.gd', 'lives = v\n\t\tchanged.emit()', 'lives = v'],
  ]);
  const second = copy('leftover', [
    ['scripts/game.gd', 'var level := 0', 'var level := 0\nvar boost := 1.0'],
    ['scripts/pickup.gd', 'Game.score += 1', 'Game.score += 1\n\t\t\tGame.boost += 0.15'],
    ['scripts/player.gd', 'input.x * speed', 'input.x * speed * Game.boost'], ['scripts/player.gd', 'input.y * speed', 'input.y * speed * Game.boost'],
    ['scripts/player.gd', '\tmove_and_slide()', '\tif is_on_wall_only() and input != Vector2.ZERO and velocity.y < 0.0:\n\t\tvelocity.y = 0.0\n\tmove_and_slide()'],
  ]);
  const [a, b] = await Promise.all([run(first, '--level', '1'), run(second)]);
  assert.deepEqual(types(a).sort(), ['costly-item', 'no-carry', 'no-jump', 'stale-text']);
  assert.deepEqual([...new Set(types(b))].sort(), ['leftover', 'leftover-restart', 'sticky-wall']);
});

test('godot: finds what is unfair', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'unfair');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const change = (file, from, to) => { const p = path.join(dir, file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replace(from, () => to)); };
  change('scripts/player.gd', 'Game.lives -= 1', 'Game.lives -= 2');                       // one mistake costs two lives
  change('scripts/crumble.gd', '	$Shape.disabled = false\n	show()', '	show()');            // comes back, but is not solid
  // The spikes come out every three seconds, and nothing says so before they do.
  change('scripts/pickup.gd', 'func _ready() -> void:', 'var time := 0.0\nfunc _physics_process(delta: float) -> void:\n	if kind != Kind.SPIKES: return\n	time += delta\n	visible = fmod(time, 3.0) > 2.2\n	if visible: for body in get_overlapping_bodies(): if body is Player: body.hurt()\n\nfunc _ready() -> void:');
  change('scripts/pickup.gd', '		Kind.SPIKES:\n			body.hurt()', '		Kind.SPIKES:\n			pass');
  // A coin on a platform that is too low to jump back from.
  change('scenes/level1.tscn', '[node name="Goal"', '[node name="Block6" parent="." instance=ExtResource("block")]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 17, -3, -8.5)\nsize = Vector3(4, 1, 4)\n\n[node name="Coin3" parent="." instance=ExtResource("coin")]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 17, -1.7, -8.5)\n\n[node name="Goal"');
  const r = await gremlin('test', path.join(dir, 'gremlin.json'), '--level', '1', '--out', path.join(tmp, 'unfair-report'), '--json');
  assert.deepEqual(types(r).filter((t) => t !== 'softlock').sort(), ['dead-end', 'double-death', 'ghost-floor', 'no-warning']);
});

test('godot: comparing two versions shows only what was changed', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'other-version'), file = path.join(dir, 'scripts', 'player.gd');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const compare = async (name) => { const r = await gremlin('compare', 'games/godot-hop', dir, '--level', '1', '--runs', '60', '--out', path.join(tmp, name), '--json'); if (r.code === 2) throw new Error(r.stderr); return { code: r.code, ...JSON.parse(r.stdout).levels[0] }; };
  const same = await compare('compare-same');
  assert.deepEqual([same.code, same.lines, same.notes, same.count.same], [0, [], [], same.count.runs]);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('coyote = 0.1'));
  fs.writeFileSync(file, text.replace('coyote = 0.1', 'coyote = 0.0'));                 // no more help for jumps that are a bit late
  const other = await compare('compare-other');
  assert.equal(other.code, 1);
  assert.ok(other.lines.some((l) => l.kind === 'lost'), JSON.stringify(other.lines.map((l) => l.title)));
  assert.ok(other.count.same > other.count.runs * 0.5, 'most moves have nothing to do with it');
});

test('unity: a game compared with itself is exactly the same', { skip: missing(() => findUnity('games/unity-hop')) }, async () => {
  const r = await gremlin('compare', 'games/unity-hop', 'games/unity-hop', '--level', '1', '--runs', '60', '--out', path.join(tmp, 'compare-unity'), '--json'), [l] = JSON.parse(r.stdout).levels;
  assert.deepEqual([r.code, l.lines, l.count.same], [0, [], l.count.runs]);
});

// Both of these are real: they were in a popular starter kit, and players reported them.
test('godot: finds a counter that never moves and a platform that falls faster on faster screens', { skip: missing(() => findGodot()) }, async () => {
  const dir = path.join(tmp, 'reported');
  fs.cpSync('games/godot-hop', dir, { recursive: true });
  const change = (file, from, to) => { const p = path.join(dir, file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replace(from, () => to)); };
  change('scripts/hud.gd', '	Game.changed.connect(refresh)\n', '');
  change('scripts/hud.gd', '"Coins %d   Lives %d" % [Game.score, Game.lives]', '"%d" % Game.score');
  change('scenes/level1.tscn', '[node name="Goal"', '[node name="Coin3" parent="." instance=ExtResource("coin")]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1.5, 1.3, 0)\n\n[node name="Goal"');
  change('scripts/crumble.gd', 'var falling := false', 'var falling := false\nvar speed := 0.0\n@onready var home := position\nfunc _process(delta: float) -> void:\n	if falling:\n		speed += 0.25\n		position.y -= speed * delta');
  change('scripts/crumble.gd', '	falling = false', '	falling = false\n	speed = 0.0\n	position = home');
  const r = await gremlin('test', dir, '--level', '1', '--out', path.join(tmp, 'reported-report'), '--json'), all = types(r);
  for (const t of ['frame-rate', 'stale-text']) assert.ok(all.includes(t), `${t} in ${all}`);
});

test('web: everything a page keeps in memory can be saved and put back', () => {
  assert.equal(execFileSync(process.execPath, ['--expose-internals', '--experimental-vm-modules', '--no-warnings', 'test/fixtures/web-memory/run.js'], { encoding: 'utf8' }).trim(), 'ok');
});

test('web: understands a page without any setup', async () => {
  const game = loadSetup('games/web-hop');
  assert.deepEqual(game.levels, ['1', '2']);
  assert.deepEqual(game.keys, { left: 'ArrowLeft', right: 'ArrowRight', jump: 'Space' });
  assert.equal(loadSetup('games/web-hop/index.html').levels.length, 2);
  const d = await game.open('2');
  try {
    const count = (list, key) => list.reduce((s, o) => ({ ...s, [o[key]]: (s[o[key]] ?? 0) + 1 }), {});
    assert.deepEqual(count(d.info.boxes, 'kind'), { ground: 5, mover: 1, crumble: 2, door: 1 });
    assert.deepEqual(count(d.info.things, 'use'), { score: 5, key: 1 });
    assert.deepEqual(count(d.info.marks, 'use'), { hazard: 2, spring: 1, checkpoint: 1 });
    assert.ok(d.info.goal);
    // A saved moment has to go on exactly as if nothing had happened.
    const rng = makeRng(5), acts = Array.from({ length: 60 }, () => Array(1 + rng.int(20)).fill(rng.int(d.info.actions.length))).flat(), at = new Set([50, 200, 350]), whole = await d.run(0, acts, { save: at });
    assert.ok(whole.ticks.length > 400);
    for (const n of at) assert.deepEqual((await d.run(whole.saved.get(n), acts.slice(n))).ticks, whole.ticks.slice(n));
  } finally { d.close(); }
});

test('web: the example is fine, and problems planted in a copy are found', async () => {
  const copy = (name, changes) => {
    const dir = path.join(tmp, name);
    fs.cpSync('games/web-hop', dir, { recursive: true });
    for (const [file, from, to] of changes) { const p = path.join(dir, file), text = fs.readFileSync(p, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(p, text.replace(from, () => to)); }
    return dir;
  };
  const run = (dir, name) => gremlin('test', dir, '--out', path.join(tmp, `${name}-report`), '--json');
  assert.deepEqual(types(await run('games/web-hop', 'web-hop')), []);
  const first = copy('web-1', [
    ['game.js', 'level.spikes.some((s) => touching(player, s))', 'level.spikes.some((s) => s.w > 40 && touching(player, s))'],
    ['game.js', 'lives -= 1;', 'lives -= 2;'],
    ['game.js', 'if (p.broken > 3) { p.solid = true; p.broken = 0; }', 'if (p.broken > 3) p.back = true;'], ['game.js', 'if (p.solid) box(p,', 'if (p.solid || p.back) box(p,'],
    ['game.js', 'respawn: plan.start };', 'respawn: player?.respawn ?? plan.start };'],
    ['game.js', 'if (player.ground === p) player.x += p.x - before;', ''],
  ]);
  const second = copy('web-2', [
    ['game.js', 'Lives ${lives}`', 'Lives 5`'],
    ['game.js', 'c.taken = true; coinsTaken += 1;', 'c.taken = true; coinsTaken += 1; if (coinsTaken === level.coins.length) showStar(level.stars[0]);'],
    ['game.js', '{ lives = 5; startLevel(', '{ startLevel('],
    ['game.js', "while (left >= STEP) { if (screen === 'playing') update(STEP); left -= STEP; }", "if (screen === 'playing') update(STEP);"],
    ['levels.js', 'x: 1760, y: 180, w: 16, h: 120', 'x: 1760, y: 260, w: 16, h: 40'],
    ['game.js', 'else player.y = s.y + s.h;', 'else { player.y = s.y + s.h; continue; }'], // the player goes on pushing up against a ceiling
  ]);
  assert.deepEqual([...new Set(types(await run(first, 'web-1')))].filter((t) => t !== 'softlock'), ['double-death', 'ghost-floor', 'harmless', 'no-carry', 'old-checkpoint']);
  assert.deepEqual([...new Set(types(await run(second, 'web-2')))], ['frame-rate', 'leftover-restart', 'script-error', 'skip', 'stale-text', 'sticky-ceiling']);
});

test('web: every setting can be given by hand', async () => {
  const file = path.join(tmp, 'web-by-hand.json');
  fs.writeFileSync(file, JSON.stringify({ engine: 'web', project: path.resolve('games/web-hop'), page: 'index.html', keys: { left: 'ArrowLeft', right: 'ArrowRight', jump: 'Space' }, start: ['Enter'], levels: 2, load: 'startLevel(n - 1)',
    player: 'player', playerSize: [24, 34], playerAnchor: [0, 0], solid: 'level.platforms', hazards: 'level.spikes', items: 'level.coins', keyItems: 'level.key', checkpoints: 'level.flags', springs: 'level.springs', enemies: 'level.enemies', goal: 'level.goal',
    lives: 'lives', score: 'coinsTaken', won: "screen === 'won'", lost: "screen === 'over'", unitsPerMeter: 24, window: [800, 600] }));
  // Going on to the next level counts as winning, also when "won" only describes the end of the game.
  const report = await gremlin('test', file, '--level', '1', '--out', path.join(tmp, 'web-by-hand'), '--json');
  assert.deepEqual(types(report), []);
  assert.ok(JSON.parse(report.stdout).summary[0].won);
});

test('unseen dangers: knows whether a wall is in the way', () => {
  const wall = { x: 0, y: 0, z: 0, w: 2, h: 2, d: 2 }, at = (x, y, z) => ({ x, y, z });
  assert.ok(crosses(wall, at(-5, 1, 1), at(5, 1, 1)));
  assert.ok(crosses(wall, at(-1, -1, -1), at(3, 3, 3)));
  assert.ok(!crosses(wall, at(-5, 3, 1), at(5, 3, 1)));
  assert.ok(!crosses(wall, at(-5, 1, 1), at(-1, 1, 1)));
});
