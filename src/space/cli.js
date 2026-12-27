import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { page } from './report.js';
import { testLevel } from './level.js';
import { localDriver } from './local.js';
import { between } from './rules.js';

const pct = (x) => `${Math.round(x * 100)}%`;
const pack = (a) => { const out = []; for (const x of a) { if (out.at(-1)?.[0] === x) out.at(-1)[1]++; else out.push([x, 1]); } return out.map(([x, n]) => `${x}*${n}`).join(' '); };
export const unpack = (s) => s.split(' ').flatMap((p) => { const [a, n] = p.split('*').map(Number); return Array(n).fill(a); });
// These come from one rule of the game, so say them once instead of once per level.
const GLOBAL = { 'turn-stops': () => 'Turning around quickly stops the player', 'pause-leak': () => 'Pausing does not stop everything', 'double-death': (f) => `Dying once costs ${f.evidence.lives[0] - f.evidence.lives[1]} lives`, 'stale-text': () => 'A number on the screen is wrong', 'leftover-restart': () => 'Starting over does not put everything back', 'no-carry': () => 'Moving platforms do not carry the player', 'sticky-wall': () => 'The player sticks to walls', 'sticky-ceiling': () => 'The player sticks to ceilings', 'frozen-animation': () => 'The running animation stops while the player keeps running', 'endless-dash': () => 'The player can fly by using a button again and again', 'old-checkpoint': () => 'A checkpoint still counts in the next level', 'old-checkpoint-restart': () => 'Checkpoints still count after starting over', 'goal-twice': () => 'Touching the goal twice can skip a level', 'keeps-moving': () => 'Something keeps pushing the player', 'weak-spring': () => 'Springs are weaker when you jump onto them', 'diagonal-speed': (f) => f.title, 'score-farm': () => 'Coins can be collected again after dying', 'multi-hit': () => 'One touch can take several hits', 'uneven-speed': (f) => f.title, 'frame-rate': (f) => f.title, 'endless-jump': () => 'The player can keep jumping in the air', immune: () => 'After one hit, nothing hurts the player any more', 'free-death': () => 'Dying does not cost a life', 'no-game-over': () => 'Running out of lives does not end the game', 'too-much-health': () => 'Health can go over the maximum' };

// `game` is a JavaScript game, or a game in another engine (see engines/index.js).
export async function testSpace(game, file, opts) {
  const levels = opts.level ? [opts.level] : game.levels, t0 = Date.now(), order = game.scenes && Object.values(game.scenes);
  const results = [], failed = [], queue = [...levels], remote = !!game.open;
  // Another engine is slower but can run many copies at once, so each level gets several searches.
  const together = remote ? opts.copies ?? 4 : 1, atOnce = remote ? Math.max(1, Math.floor((availableParallelism() * 0.8) / together)) : 8;
  const one = (level) => remote ? testLevel((how) => game.open(level, how), { ticks: opts.runs * 2000, seed: opts.seed, together, order, fast: game.fast, first: level === game.levels[0] && game.levels.length > 2, log: (s) => process.stderr.write(`  level ${level} ${s}\n`) }) : new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { workerData: { file, level, ticks: opts.runs * 4000, seed: opts.seed, first: level === game.levels[0] && game.levels.length > 2 } });
    w.once('message', resolve); w.once('error', reject);
  });
  // A long test may get cut off, so what was found so far is always in the report.
  const early = (level) => {
    if (results.length === levels.length) return;
    try {
      const left = levels.filter((l) => !results.some((r) => r.summary.level === l)), { findings } = save(game, opts, results, { failed, t0, left });
      process.stderr.write(`  level ${level} is in ${path.join(opts.out, 'report.json')} now (${findings.length} problem${findings.length === 1 ? '' : 's'} so far, ${left.length} level${left.length === 1 ? '' : 's'} to go)\n`);
    } catch (e) { process.stderr.write(`  could not write the report so far: ${e.message}\n`); } // the whole report still comes at the end
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, levels.length) }, async () => { while (queue.length) { const level = queue.shift(); try { results.push(await one(level)); early(level); } catch (e) {
      // An engine can stop for reasons that have nothing to do with the game, so a level gets a second chance.
      if (remote && /closed by itself|stopped answering|Could not start/.test(e.message)) { process.stderr.write(`  level ${level} ${e.message.split('\n')[0]} Trying this level again.${e.message.split('\n').slice(1).filter((l) => l.trim()).slice(-4).map((l) => `\n    ${l.slice(0, 200)}`).join('')}\n`); try { results.push(await one(level)); early(level); continue; } catch (again) { e = again; } }
      failed.push({ level, message: e.message, error: e });
    } } }));
  // One level going wrong should not cost the rest of the report.
  if (!results.length) throw failed[0].error;
  results.sort((a, b) => levels.indexOf(a.summary.level) - levels.indexOf(b.summary.level));
  await between(results, order, remote && ((level) => game.open(level)));
  const { report, findings } = save(game, opts, results, { failed, t0 });
  if (opts.json) console.log(JSON.stringify(report));
  else {
    console.log(`${report.meta.moves.toLocaleString('en-US')} moves in ${report.meta.seconds}s\n`);
    for (const s of report.summary) console.log(`  ${s.level}. ${s.name.padEnd(14)} ${s.won ? `fastest ${s.seconds.toFixed(1).padStart(5)}s   hardest jump works ${pct(Math.min(1, ...s.jumps.map((j) => j.success))).padStart(4)}` : (s.endless ? 'no goal found, so only explored' : 'not finished').padEnd(43)}   coins ${s.coins}`);
    if (report.summary.some((s) => s.endless)) console.log('\nWithout a goal, everything that needs a way to finish the level is skipped. If there is one, say where in gremlin.json: "goal": "path/to/it", or "won": an expression.');
    if (game.keys) console.log(`\nWhat Gremlin is reading (wrong? see docs/ENGINES.md):\n  buttons  ${Object.entries(game.keys).filter(([, k]) => k).map(([d, k]) => `${d}: ${k}`).join(', ')}\n  level ${report.summary[0].level}  ${Object.entries(report.summary[0].reads).map(([k, x]) => `${k}: ${x ?? 'none found'}`).join(', ')}`);
    console.log(findings.length ? `\n${findings.length} problems\n` : '\nNo problems found.');
    for (const f of findings) console.log(`${f.id}. [${f.severity}] ${f.title}\n   ${f.detail}${String(f.level).includes(',') ? ` Seen on levels ${f.level}.` : ''}\n`);
    const unproven = report.summary.reduce((s, x) => s + x.unproven, 0);
    for (const f of report.failed) console.log(`Gremlin could not finish testing level ${f.level}, so anything above leaves that level out. The error was: ${f.message}\n`);
    if (unproven) console.log(`${unproven} more possible problem${unproven === 1 ? '' : 's'} did not happen again when replayed from the start, so ${unproven === 1 ? 'it is' : 'they are'} not counted. Check ${unproven === 1 ? 'it' : 'them'} yourself if you can:\n${report.summary.flatMap((s) => (s.doubtful ?? []).map((q) => `  - ${q.title}: ${q.detail}`)).join('\n')}\n`);
    console.log(`Report: ${path.resolve(opts.out, 'report.html')}`);
  }
  if (failed.length) { if (process.env.GREMLIN_DEBUG) for (const f of failed) console.error(f.error.stack); return 2; }
  return findings.some((f) => f.severity === 'high') ? 1 : 0;
}

const whatOf = (f) => f.detail.replace(/ It happened in \d+ attempts?\.$/, '');

// Gremlin thinks in meters with y up. In the report, places are the game's own coordinates, as in its code and editor.
export function ownPlaces(text, { unit = 1, down = false } = {}) {
  if (unit === 1 && !down) return text;
  const n = (v, digits) => { const x = Number(v) * unit; return x.toFixed(unit >= 5 ? 0 : digits).replace(/^-(0(\.0+)?)$/, '$1'); }, digits = (v) => /\.(\d+)/.exec(v)?.[1].length ?? 0;
  return text.replace(/\bx (-?\d+(?:\.\d+)?), y (-?\d+(?:\.\d+)?)(?:, z (-?\d+(?:\.\d+)?))?/g, (_, x, y, z) => `x ${n(x, digits(x))}, y ${n(down ? -y : y, digits(y))}${z === undefined || down ? '' : `, z ${n(z, digits(z))}`}`);
}

// Writes the report. `left`: the levels that are still being tested.
function save(game, opts, results, { failed, t0, left = [] }) {
  const levels = opts.level ? [opts.level] : game.levels, sorted = [...results].sort((a, b) => levels.indexOf(a.summary.level) - levels.indexOf(b.summary.level));
  const findings = [];
  const sticky = sorted.some((r) => r.findings.some((f) => f.type === 'sticky-wall'));
  const own = (r, text) => ownPlaces(text, { unit: r.summary.unit, down: game.engine === 'web' || (game.engine === 'godot' && r.summary.flat) });
  for (const [f, clip] of sorted.flatMap((r) => r.findings.map((f, i) => [{ ...f, title: own(r, f.title), detail: own(r, f.detail) }, r.clips[i]]))) {
    if (sticky && f.type === 'hover') continue; // hanging on a wall is one problem, not two
    const same = f.type === 'script-error' ? findings.find((x) => x.type === f.type && whatOf(x) === whatOf(f)) : GLOBAL[f.type] ? findings.find((x) => x.type === f.type) : f.evidence.kind && findings.find((x) => x.type === f.type && x.evidence.kind === f.evidence.kind);
    if (same) { if (!same.level.split(', ').includes(f.level)) same.level += `, ${f.level}`; if (f.type === 'script-error') { same.title = 'The game reports an error on several levels'; same.detail = whatOf(same); } if (f.type === 'dead-checkpoint') same.title = 'Several checkpoints do not work'; continue; }
    if (GLOBAL[f.type]) f.title = GLOBAL[f.type](f);
    f.clip = clip;
    findings.push(f);
  }
  const rank = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  findings.forEach((f, i) => { f.id = i + 1; f.start = String(f.level).split(', ')[0]; });

  const report = { meta: { game: game.name, space: '3d', seed: opts.seed, moves: sorted.reduce((s, r) => s + r.summary.moves, 0), seconds: ((Date.now() - t0) / 1000).toFixed(1), ...(left.length && { unfinished: left }) },
    findings: findings.map(({ actions, where, clip, ...f }) => ({ ...f, replay: { level: f.start, ticks: actions.length, actions: pack(actions) } })), summary: sorted.map((r) => { const { path: p, win, fall, ...s } = r.summary; if (s.doubtful) s.doubtful = s.doubtful.map((q) => ({ title: own(r, q.title), detail: own(r, q.detail) })); return s.reads?.goal ? { ...s, reads: { ...s.reads, goal: own(r, s.reads.goal) } } : s; }), failed: failed.map(({ level, message }) => ({ level, message })) };
  fs.mkdirSync(opts.out, { recursive: true });
  fs.writeFileSync(path.join(opts.out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(opts.out, 'report.html'), page(report, findings));
  return { report, findings };
}

export async function showSpace(game, file, number, { from, to, every }) {
  if (!file?.endsWith('.json') || !number) throw new Error('For 3D games, use: gremlin show <game> <report.json> <problem number>');
  const f = JSON.parse(fs.readFileSync(file, 'utf8')).findings.find((x) => x.id === Number(number));
  if (!f) throw new Error(`No problem number ${number} in that report.`);
  const d = game.open ? await game.open(f.replay.level) : localDriver(game, f.replay.level), names = d.info.actions;
  const r = await d.run(0, unpack(f.replay.actions));
  d.close();
  console.log(`${f.title}\n${f.detail}\n`);
  r.ticks.slice(0, to).forEach((p, i) => {
    const ev = p.events.map((e) => [e.type, e.by ?? e.source ?? e.item].filter(Boolean).join(' ')).concat(p.status === 'playing' ? [] : p.status).join(', ');
    if (i >= from && ((i - from) % every === 0 || ev)) console.log(`tick ${String(i + 1).padStart(4)}  ${names[p.a % 1000].padEnd(8)}  x ${p.x.toFixed(2)}  y ${p.y.toFixed(2)}  z ${p.z.toFixed(2)}  ${p.on > 0 ? `on box ${p.on}` : p.on ? 'on something' : 'in the air'}  health ${p.hp}${ev ? `  [${ev}]` : ''}`);
  });
  for (const [message, at] of r.errors ?? []) console.log(`error: ${message} (${at})`);
  if (r.crash) console.log(`crash: ${r.crash.message} ${r.crash.at}`);
}
