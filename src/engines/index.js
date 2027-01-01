// Games made in other engines are described by a small setup file (JSON). See docs/ENGINES.md.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateOf } from './lock.js';
import { calibrate, connect, remoteDriver } from '../space/remote.js';
import * as godot from './godot/launch.js';
import * as unity from './unity/launch.js';
import * as web from './web/launch.js';
import { learn, WrongMap } from './learn.js';

const ENGINES = { godot, unity, web };
const DIRS = { n: ['up'], ne: ['up', 'right'], e: ['right'], se: ['down', 'right'], s: ['down'], sw: ['down', 'left'], w: ['left'], nw: ['up', 'left'] };

// Every combination of direction and jump that the game has buttons for. `extra` buttons (dash, attack, use) are
// combined with the directions too.
export function buttonsFor(keys) {
  const list = (k) => (keys[k] ? [keys[k]].flat() : null), out = { wait: [] };
  const dirs = Object.entries(DIRS).filter(([, ks]) => ks.every(list));
  for (const [d, ks] of dirs) out[d] = ks.flatMap(list);
  if (list('jump')) { out.jump = list('jump'); for (const [d] of dirs) out[`${d}+jump`] = [...out[d], ...list('jump')]; }
  for (const key of [keys.extra ?? []].flat().slice(0, 2)) {
    const name = /jump/i.test(key) ? 'act' : key.replace(/^key:/, '').toLowerCase();
    out[name] = [key];
    for (const [d] of dirs) out[`${d}+${name}`] = [...out[d], key];
  }
  // Only pressed on purpose, by single checks (trials.js).
  if (out.e && out.w) out.both = [...out.w, ...out.e];
  if (list('pause')) out.pause = list('pause');
  return out;
}

function readSetup(file) {
  if (/\.html?$/i.test(file)) return { engine: 'web', page: path.basename(file), base: path.dirname(file) };
  if (!fs.statSync(file).isDirectory()) return { ...JSON.parse(fs.readFileSync(file, 'utf8')), base: path.dirname(file) };
  const has = (name) => fs.existsSync(path.join(file, name));
  if (has('gremlin.json')) return readSetup(path.join(file, 'gremlin.json'));
  const engine = has('project.godot') ? 'godot' : has('ProjectSettings/ProjectVersion.txt') ? 'unity' : has('index.html') ? 'web' : null;
  if (!engine) throw new Error(`There is no gremlin.json in ${file}, and no Godot project, Unity project or index.html either.`);
  return { engine, base: file };
}

// `instead`: use the project in this folder, but this setup file. For an earlier version, which may not have one yet.
export function loadSetup(file, instead) {
  const { base, ...setup } = readSetup(file), engine = ENGINES[setup.engine];
  if (!engine) throw new Error(`"engine" must be one of: ${Object.keys(ENGINES).join(', ')}.`);
  const project = instead ?? path.resolve(base, setup.project ?? '.');
  // A web page says less about itself than a project does, so it has to be tried first.
  const seen = engine.scout?.(project, setup);
  const keys = { ...(seen ? seen.keys : engine.guessKeys(project)), ...setup.keys };
  if ((!keys.left || !keys.right) && !engine.candidates) throw new Error('Gremlin does not know which buttons move the player. Add "keys" to the setup file, such as { "left": "move_left", "right": "move_right", "jump": "jump" }.');
  const scenes = seen ? Object.fromEntries(seen.scenes.map((s, i) => [String(i + 1), s])) : Array.isArray(setup.levels) ? Object.fromEntries(setup.levels.map((s, i) => [String(i + 1), s])) : setup.levels ?? { 1: engine.mainLevel(project) };
  let ready, buttons = buttonsFor(keys), learning = null;
  const shared = {}; // which numbers are the health, lives and score, as far as some level showed it
  const known = new Map(); // level -> what trying things showed
  const sourceOf = engine.sourceOf?.(project);
  async function start(level, { fps, learned, draw } = {}) {
    ready ??= engine.prepare(project, setup.enginePath, (s) => process.stderr.write(`${s}\n`), Object.values(scenes));
    const link = await connect(engine.launcher(ready, { ...setup, learned, scene: scenes[level], buttons: Object.values(buttons) }, setup.ticksPerSecond, fps, draw), { buttons });
    if (sourceOf) { const { ask } = link; link.ask = async (q) => { const a = await ask(q); if (a.errors) a.errors = a.errors.map(([message, at, ...more]) => [message, sourceOf(at), ...more]); return a; }; }
    return link;
  }
  // Names differ from game to game, so find out what things are by trying them. What the setup file says always counts.
  // The answer is remembered until the project, the setup or Gremlin itself changes.
  async function find(level) {
    const same = createHash('sha1').update(JSON.stringify([level, setup, engine.looks(project), stateOf([path.dirname(fileURLToPath(import.meta.url))])])).digest('hex'), file = path.join(os.tmpdir(), 'gremlin', `learned-${same}.json`);
    const use = (own) => { for (const k of Object.keys(keys)) delete keys[k]; Object.assign(keys, own); buttons = buttonsFor(keys); };
    try { const old = JSON.parse(fs.readFileSync(file, 'utf8')); use(old.keys); for (const k of ['health', 'lives', 'score']) shared[k] ??= old[k]; return old; } catch { /* not yet */ }
    const learned = await tryOut(level);
    if (learned.keys) try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(learned)); fs.renameSync(`${file}.${process.pid}`, file); } catch { /* then it is found out again next time */ }
    return learned;

    async function tryOut(level) {
      let learned = {};
      for (let round = 0; round < 3; round++) {
        const link = await start(level, { learned });
        let got;
        try { got = await learn(link, { engine: setup.engine, level, keys, candidates: engine.candidates(project), fixed: setup.keys, known: shared, things: setup.things, trying: setup.learn !== false }); }
        catch (e) { if (e instanceof WrongMap) throw e; process.stderr.write(`Gremlin could not try out what is what in level ${level} (${e.message.split('\n')[0]}), so it goes by names there.\n`); return learned; }
        finally { link.close(); }
        use(got.keys);
        learned = { ...learned, ...got };
        for (const k of ['health', 'lives', 'score']) shared[k] ??= got[k];
        if (!got.player) break; // otherwise it was somebody else, so look again
      }
      return learned;
    }
  }
  return {
    engine: setup.engine, project, name: setup.name ?? path.basename(project), space: '3d', levels: Object.keys(scenes), scenes, keys, fast: engine.fast,
    // Every button that the project mentions.
    candidates: () => engine.candidates?.(project) ?? [],
    // What trying things out showed in this level, for `gremlin names`.
    learned: (level) => known.get(level), setup,
    // fps: draw this many frames per second instead of one per tick, as a faster screen would.
    // draw: also draw the game, so that pictures can be taken.
    async open(level, { fps, draw } = {}) {
      if (engine.candidates && (setup.learn !== false || setup.things)) {
        // The buttons are the same everywhere, so the first level that is opened finds them, and the others wait for it.
        if (!known.has(level)) { const before = learning; known.set(level, (async () => { await before; return find(level); })()); learning ??= known.get(level); }
        await known.get(level);
      }
      const link = await start(level, { fps, draw, learned: await known.get(level) });
      return calibrate(remoteDriver(link, { level, name: path.basename(scenes[level]).replace(/\.\w+$/, '') }));
    },
  };
}
