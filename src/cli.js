#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { loadGame, playAll } from './pool.js';
import { loadSetup } from './engines/index.js';
import { playRound, replay, BOTS, botsFor } from './run.js';
import { testKits, floorTable } from './runs.js';
import { analyze, summarize, gearJobs } from './analyze.js';
import { clip, html } from './report.js';
import { dangerCells } from './nav.js';
import { testSpace, showSpace } from './space/cli.js';
import { look, pictures, trial } from './probe/cli.js';
import { names } from './probe/names.js';
import { compareGames } from './space/versions.js';
import { earlier } from './engines/since.js';

const HELP = `Gremlin: crash-test dummies for games.

  gremlin test <game> [--level 3] [--bot careful] [--runs 200] [--seed 1] [--out report] [--json]
      Play the game many times and report problems. <game> is a JavaScript adapter (docs/ADAPTER.md),
      a web page (index.html), or a Godot or Unity project with a gremlin.json (docs/ENGINES.md).
      Writes report.json and report.html to the --out folder.
      Exit code: 0 no high-severity problems, 1 some found, 2 Gremlin itself failed.

  gremlin show <game.js> <round> [--from 0] [--to 60] [--every 1] [--seed 1] [--kit a,b]
      Print a round as text. Round names look like "3-careful-12" and come from the report.
      Use the same --seed as the test.

  gremlin show <3d game> <report.json> <problem number> [--from 0] [--to 90] [--every 5]
      For 3D, web, Godot and Unity games: print where the player is, tick by tick, in one of the reported replays.

  gremlin compare <game> --since HEAD [--level 3] [--runs 200] [--out report]
  gremlin compare <old game> <new game>
      Play two versions with the same buttons and say what is different: what worked before and does not now, and the
      other way around. For platformers: Godot, Unity, web, and 3D games in JavaScript. The old version can be any commit,
      branch or tag in git. Exit code: 0 nothing plays differently, 1 something does, 2 Gremlin itself failed.

  gremlin compare <before/report.json> <after/report.json>
      What changed between the problems that two tests found.

  gremlin names <game> [--out review]
      Show which buttons, objects and values Gremlin recognized by trying things, and what it is not sure about,
      so you can correct it in gremlin.json. For Godot and Unity games.

  gremlin look <game> [--level 3] [--out review]
      Describe every level in words and maps, and list what looks odd, for an AI that reads the game's code (docs/REVIEW.md).

  gremlin film <game> [--level 3] [--out review]
  gremlin film <game> "right 1, right+jump 0.3, wait 1" [--level 3] [--every 0.25] [--close]
      Take pictures of the real game, for an AI or a person to look at: of everything in every level, or of what these
      buttons do. --close follows the player. --last makes one large picture of the last moment. In 3D, --turn 90,
      --tilt 30 (degrees) and --zoom 0.5 (half as far away) look from somewhere else.

  gremlin try <game> <experiments.mjs> [--out review]
      Run experiments that prove or disprove suspicions in the real game (docs/REVIEW.md).`;

const { values: v, positionals: [cmd, ...args] } = parseArgs({ allowPositionals: true, options: {
  level: { type: 'string' }, bot: { type: 'string' }, runs: { type: 'string', default: '200' }, seed: { type: 'string', default: '1' }, out: { type: 'string', default: 'report' },
  json: { type: 'boolean' }, from: { type: 'string', default: '0' }, to: { type: 'string' }, every: { type: 'string', default: '1' }, kit: { type: 'string' }, since: { type: 'string' }, close: { type: 'boolean' }, last: { type: 'boolean' }, turn: { type: 'string' }, tilt: { type: 'string' }, zoom: { type: 'string' }, help: { type: 'boolean' } } });
const ROUND = /^(.+)-(careful|casual|reckless|gremlin)-(\d+)$/;
const pct = (x) => `${Math.round(x * 100)}%`;
const int = (name) => { const n = Number(v[name]); if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a whole number, got "${v[name]}"`); return n; };

async function test(file) {
  if (!file) throw new Error('Which game? Example: gremlin test games/dungeon/dungeon.js');
  file = path.resolve(file);
  const game = await loadGame(file), runs = int('runs'), seed = int('seed');
  if (!runs) throw new Error('--runs must be at least 1');
  if (v.level && !game.levels.includes(v.level)) throw new Error(`No level "${v.level}". Levels: ${game.levels.join(', ')}`);
  if (game.space === '3d') { process.exitCode = await testSpace(game, file, { ...v, runs, seed }); return; }
  if (v.bot && !BOTS[v.bot]) throw new Error(`No bot "${v.bot}". Bots: ${Object.keys(BOTS).join(', ')}`);
  const jobs = [];
  for (const level of v.level ? [v.level] : game.levels) for (const bot of v.bot ? [v.bot] : botsFor(game)) for (let index = 0; index < runs; index++) jobs.push({ level, bot, index, order: jobs.length });
  const t0 = Date.now(), records = await playAll(file, jobs, seed);
  const gearRounds = v.bot ? [] : await playAll(file, gearJobs(game, v.level ? [v.level] : game.levels, runs), seed);
  const kits = game.floors && !v.bot ? await testKits(game, (js) => playAll(file, js, seed), runs, [...new Set(records.flatMap((r) => Object.keys(r.repeats)))]) : null;
  const findings = analyze(game, records, gearRounds, kits), summary = summarize(game, records), clips = {};
  for (const f of findings) {
    const { run, kit } = f.replay, [, level, bot, index] = ROUND.exec(run), r = kit ? null : records.find((x) => x.id === run);
    const again = playRound(game, { level, bot, index: Number(index), baseSeed: seed, kit });
    if (r && (again.record.ticks !== r.ticks || again.record.outcome !== r.outcome)) throw new Error(`Round ${r.id} played out differently the second time. The game must be deterministic: use only the seed for randomness, never Math.random() or the clock.`);
    f.replay.actions = again.actions.join('');
    clips[f.id] = clip(game, { level, seed: again.record.seed, kit, actions: again.actions }, f.replay.tick);
  }
  const report = { meta: { game: game.name, rounds: records.length + gearRounds.length + (kits?.rounds ?? 0), seed, runs, seconds: ((Date.now() - t0) / 1000).toFixed(1) }, findings, summary, floors: game.floors ? floorTable(game, records) : undefined,
    gear: kits?.items.map(({ item, win, dudWin, gain }) => ({ item, win, dudWin, gain })) };
  fs.mkdirSync(v.out, { recursive: true });
  fs.writeFileSync(path.join(v.out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(v.out, 'report.html'), html(report, clips));
  if (v.json) console.log(JSON.stringify(report));
  else {
    console.log(`${report.meta.rounds} rounds in ${report.meta.seconds}s\n`);
    for (const s of summary) console.log(`  ${s.level}. ${s.name.padEnd(12)} ${Object.entries(s.bots).map(([b, x]) => `${b} wins ${pct(x.won).padStart(4)}`).join('   ')}`);
    if (report.floors) { console.log('\n  Runs that reach each floor'); for (const [b, f] of Object.entries(report.floors)) console.log(`  ${b.padEnd(10)} ${f.map((x) => pct(x).padStart(5)).join('')}`); }
    console.log(findings.length ? `\n${findings.length} problems\n` : '\nNo problems found.');
    if (!game.dropGear && !game.giveGear) console.log('Note: item tests were skipped because the game has no dropGear(). See docs/ADAPTER.md.\n');
    for (const f of findings) console.log(`${f.id}. [${f.severity}] ${f.title}\n   ${f.detail}\n   Replay: round ${f.replay.run}${f.replay.kit ? ` --kit ${f.replay.kit.join(',')}` : ''}, tick ${f.replay.tick}\n`);
    console.log(`Report: ${path.resolve(v.out, 'report.html')}`);
  }
  process.exitCode = findings.some((f) => f.severity === 'high') ? 1 : 0;
}

async function show(file, id, extra) {
  const game = await loadGame(path.resolve(file ?? ''));
  if (game.space === '3d') return showSpace(game, id, extra, { from: int('from'), to: v.to ? int('to') : undefined, every: Math.max(1, int('every')) });
  const m = ROUND.exec(id ?? '');
  if (!m) throw new Error('Round names look like "3-careful-12".');
  const { record, actions } = playRound(game, { level: m[1], bot: m[2], index: Number(m[3]), baseSeed: int('seed'), kit: v.kit?.split(',') });
  const from = int('from'), to = v.to ? int('to') : from + 20, { frames } = replay(game, { ...record, kit: v.kit?.split(',') }, actions, from, to), every = Math.max(1, int('every'));
  console.log(`Round ${id}: ${record.outcome} after ${record.ticks} ticks. Choices: ${JSON.stringify(record.policy)}\n@ player, > exit, D door, G gate, v one-way drop, lowercase = enemy, capital = item, ! = about to be hit\n`);
  for (const f of frames.filter((_, i) => i % every === 0)) {
    const g = f.map.map((r) => r.map((c) => ({ wall: '#', floor: '.', void: ' ', goal: '>', door: 'D', gate: 'G', ledge: 'v' })[c] ?? '.'));
    const put = (x, y, c) => { if (g[y]?.[x] !== undefined) g[y][x] = c; };
    for (const o of f.things) if (o.danger) for (const [x, y] of dangerCells(o)) if (g[y]?.[x] === '.') put(x, y, '!');
    for (const o of f.things) put(o.x, o.y, o.role === 'enemy' ? o.kind[0] : o.kind[0].toUpperCase());
    put(f.player.x, f.player.y, '@');
    console.log(`tick ${f.t}  action ${f.action}  at ${f.player.x},${f.player.y}  health ${f.player.hp}/${f.player.maxHp}  score ${f.score}${f.crash ? `  CRASH ${f.crash}` : ''}${f.events.length ? `  ${JSON.stringify(f.events)}` : ''}`);
    console.log(g.map((r) => r.join('')).join('\n') + '\n');
  }
}

// Two games, or one game and an earlier version of it from git.
async function versions([a, b]) {
  if (b) return [await loadGame(path.resolve(a)), await loadGame(path.resolve(b))];
  const file = path.resolve(a), now = await loadGame(file);
  if (now.engine) return [loadSetup(file, earlier(now.project, v.since).folder), now];
  // A game in JavaScript may use files from anywhere in its repository.
  let top = path.dirname(file);
  while (!fs.existsSync(path.join(top, '.git'))) { if (path.dirname(top) === top) throw new Error(`${file} is not in a git repository.`); top = path.dirname(top); }
  return [await loadGame(path.join(earlier(top, v.since).folder, path.relative(top, file))), now];
}

const isReport = (f) => { try { return Array.isArray(JSON.parse(fs.readFileSync(f, 'utf8')).findings); } catch { return false; } };

function compare(a, b) {
  const [x, y] = [a, b].map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const key = (f) => `${f.type}: ${f.title.replace(/\d+(\.\d+)?s/, 'N s')}`, had = new Set(x.findings.map(key)), has = new Set(y.findings.map(key));
  const list = (title, fs_) => console.log(`${title}: ${fs_.length || 'none'}${fs_.map((f) => `\n  - ${f.title}`).join('')}`);
  list('Fixed', x.findings.filter((f) => !has.has(key(f)))); list('New', y.findings.filter((f) => !had.has(key(f)))); list('Still there', y.findings.filter((f) => had.has(key(f))));
  const both = y.summary.map((s) => [s, x.summary.find((o) => o.level === s.level)]).filter(([, old]) => old), won = (s) => (s.endless ? 'no goal' : s.won ? `fastest ${s.seconds.toFixed(1)}s, hardest jump ${pct(Math.min(1, ...s.jumps.map((j) => j.success)))}` : 'not finished');
  console.log(y.meta.space ? '\nLevels' : '\nWin rates');
  for (const [s, old] of both) console.log(`  ${s.level}. ${s.name.padEnd(12)} ${s.bots ? Object.keys(s.bots).filter((k) => old.bots?.[k]).map((k) => `${k} ${pct(old.bots[k].won)} -> ${pct(s.bots[k].won)}`).join('   ') : `${won(old)} -> ${won(s)}`}`);
}

try {
  if (cmd === 'test' && !v.help) await test(args[0]);
  else if (cmd === 'show' && !v.help) await show(...args);
  else if (cmd === 'compare' && args.length === 2 && !v.help && args.every(isReport)) compare(...args);
  else if (cmd === 'compare' && args.length === (v.since ? 1 : 2) && !v.help) process.exitCode = await compareGames(...await versions(args), { level: v.level, runs: int('runs'), seed: int('seed'), out: v.out, json: v.json });
  else if ((cmd === 'look' || cmd === 'try' || cmd === 'names' || cmd === 'film') && args[0] && !v.help) {
    const game = await loadGame(path.resolve(args[0]));
    if (!game.engine) throw new Error('This works for Godot, Unity and web games.');
    process.exitCode = cmd === 'film' ? await pictures(game, args[1], { level: v.level, out: v.out === 'report' ? 'review' : v.out, every: v.every === '1' ? undefined : Number(v.every), close: v.close, last: v.last, view: v.turn || v.tilt || v.zoom ? Object.fromEntries(['turn', 'tilt', 'zoom'].filter((k) => v[k]).map((k) => [k, Number(v[k])])) : undefined }) : cmd === 'names' ? await names(game, { out: v.out === 'report' ? 'review' : v.out }) : cmd === 'look' ? await look(game, { level: v.level, out: v.out === 'report' ? 'review' : v.out }) : await trial(game, args[1], { out: v.out === 'report' ? null : v.out });
  }
  else { console.log(HELP); if (!v.help && cmd !== 'help') process.exitCode = 2; }
} catch (e) { console.error(process.env.GREMLIN_DEBUG ? e.stack : `Error: ${e.message}`); process.exitCode = 2; }
