// Games made in other engines are described by a small setup file (JSON). See docs/ENGINES.md.
import fs from 'node:fs';
import path from 'node:path';
import { calibrate, connect, remoteDriver } from '../space/remote.js';
import * as godot from './godot/launch.js';
import * as unity from './unity/launch.js';
import * as web from './web/launch.js';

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

// A setup file, a web page, or a folder with a game in it.
function readSetup(file) {
  if (/\.html?$/i.test(file)) return { engine: 'web', page: path.basename(file), base: path.dirname(file) };
  if (!fs.statSync(file).isDirectory()) return { ...JSON.parse(fs.readFileSync(file, 'utf8')), base: path.dirname(file) };
  const has = (name) => fs.existsSync(path.join(file, name));
  if (has('gremlin.json')) return readSetup(path.join(file, 'gremlin.json'));
  const engine = has('project.godot') ? 'godot' : has('ProjectSettings/ProjectVersion.txt') ? 'unity' : has('index.html') ? 'web' : null;
  if (!engine) throw new Error(`There is no gremlin.json in ${file}, and no Godot project, Unity project or index.html either.`);
  return { engine, base: file };
}

export function loadSetup(file) {
  const { base, ...setup } = readSetup(file), engine = ENGINES[setup.engine];
  if (!engine) throw new Error(`"engine" must be one of: ${Object.keys(ENGINES).join(', ')}.`);
  const project = path.resolve(base, setup.project ?? '.');
  // A web page says less about itself than a project does, so it has to be tried first.
  const seen = engine.scout?.(project, setup);
  const keys = { ...(seen ? seen.keys : engine.guessKeys(project)), ...setup.keys };
  if (!keys.left || !keys.right) throw new Error('Gremlin does not know which buttons move the player. Add "keys" to the setup file, such as { "left": "move_left", "right": "move_right", "jump": "jump" }.');
  const scenes = seen ? Object.fromEntries(seen.scenes.map((s, i) => [String(i + 1), s])) : Array.isArray(setup.levels) ? Object.fromEntries(setup.levels.map((s, i) => [String(i + 1), s])) : setup.levels ?? { 1: engine.mainLevel(project) };
  const buttons = buttonsFor(keys);
  let ready;
  const sourceOf = engine.sourceOf?.(project);
  return {
    engine: setup.engine, project, name: setup.name ?? path.basename(project), space: '3d', levels: Object.keys(scenes), scenes, keys, fast: engine.fast,
    // fps: draw this many frames per second instead of one per tick, as a faster screen would.
    async open(level, { fps } = {}) {
      ready ??= engine.prepare(project, setup.enginePath, (s) => process.stderr.write(`${s}\n`), Object.values(scenes));
      const link = await connect(engine.launcher(ready, { ...setup, scene: scenes[level], buttons: Object.values(buttons) }, setup.ticksPerSecond, fps), { buttons });
      if (sourceOf) { const { ask } = link; link.ask = async (q) => { const a = await ask(q); if (a.errors) a.errors = a.errors.map(([message, at]) => [message, sourceOf(at)]); return a; }; }
      return calibrate(remoteDriver(link, { level, name: path.basename(scenes[level]).replace(/\.\w+$/, '') }));
    },
  };
}
