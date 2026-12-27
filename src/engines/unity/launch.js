// Finds Unity, makes a private copy of the project, builds it, and starts it without a window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash } from '../../rng.js';
import { countersOf, latchesOf, pickupsOf } from '../pickups.js';
import { shareCopy, stateOf, throwAway } from '../lock.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKIP = new Set(['.git', 'node_modules', '.claude', '.vs', '.idea', '.gremlin-copy']);
const read = (f) => fs.readFileSync(f, 'utf8');

export function findUnity(project, given) {
  for (const p of [given, process.env.UNITY]) if (p) { if (fs.existsSync(p)) return p; throw new Error(`There is no Unity at ${p}.`); }
  const want = /m_EditorVersion: (\S+)/.exec(read(path.join(project, 'ProjectSettings', 'ProjectVersion.txt')))?.[1];
  const hubs = ['C:/Program Files/Unity/Hub/Editor', '/Applications/Unity/Hub/Editor', path.join(os.homedir(), 'Unity/Hub/Editor')], found = [];
  for (const h of hubs) for (const v of fs.existsSync(h) ? fs.readdirSync(h) : []) for (const f of ['Editor/Unity.exe', 'Unity.app/Contents/MacOS/Unity', 'Editor/Unity']) if (fs.existsSync(path.join(h, v, f))) { found.push([v, path.join(h, v, f)]); break; }
  const exact = found.find(([v]) => v === want);
  if (!exact) throw new Error(`This project needs Unity ${want}${found.length ? `, but only ${found.map(([v]) => v).join(', ')} is installed` : ', which was not found'}. Set "enginePath" in the setup file to use another version.`);
  return exact[1];
}

// Copy only what changed since last time. The original project is never written to.
// `before` lists what was copied last time, because Unity adds and rewrites files of its own.
function mirror(from, to, before, now, at) {
  let n = 0;
  fs.mkdirSync(path.join(to, at), { recursive: true });
  for (const f of fs.readdirSync(path.join(from, at))) {
    const rel = `${at}/${f}`, a = path.join(from, rel), b = path.join(to, rel);
    if (SKIP.has(f) || f === 'Editor' || f === 'Editor.meta' || OWN.has(rel)) continue;
    const s = fs.statSync(a);
    if (s.isDirectory()) { n += mirror(from, to, before, now, rel); continue; }
    now[rel] = `${s.size} ${s.mtimeMs}`;
    if (before[rel] === now[rel] && fs.existsSync(b)) continue;
    if (f.endsWith('.asmdef')) fs.writeFileSync(b, withGremlin(read(a)));
    else if (f.endsWith('.cs')) { const old = read(a), text = ownCoroutines(old); if (text === old) fs.copyFileSync(a, b); else fs.writeFileSync(b, text); }
    else fs.copyFileSync(a, b);
    n++;
  }
  return n;
}
const OWN = new Set(['Packages/manifest.json', 'Packages/packages-lock.json', 'ProjectSettings/ProjectSettings.asset']);

// Scripts in their own assembly only see Gremlin's stand-ins when it is on their list.
function withGremlin(text) {
  const def = JSON.parse(text.replace(/^\uFEFF/, ''));
  def.references = [...(def.references ?? []), 'Gremlin'];
  return JSON.stringify(def, null, 2);
}

// Unity starts "IEnumerator Start()" and the like by itself, out of Gremlin's sight. Start them the normal way instead.
export function ownCoroutines(text) {
  return text.replace(/^([ \t]*(?:(?:public|private|protected|internal)\s+)?)((?:System\.Collections\.)?IEnumerator)\s+(Start|On(?:Trigger|Collision)(?:Enter|Exit)(?:2D)?)\s*\(([^)]*)\)/gm, (_, access, type, name, args) =>
    `${access}void ${name}(${args}) { StartCoroutine(Gremlin${name}(${args.trim() ? args.trim().split(/\s+/).at(-1) : ''})); } ${type} Gremlin${name}(${args})`);
}

const write = (file, text) => { if (fs.existsSync(file) && read(file) === text) return 0; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return 1; };

const PARTS = ['Assets', 'Packages', 'ProjectSettings'];
export function prepare(project, enginePath, log = () => {}, scenes = []) {
  if (!fs.existsSync(path.join(project, 'ProjectSettings', 'ProjectVersion.txt'))) throw new Error(`${project} is not a Unity project.`);
  const own = fs.readdirSync(path.join(HERE, 'Gremlin')).map((f) => read(path.join(HERE, 'Gremlin', f))), state = `${hash([read(fileURLToPath(import.meta.url)), read(path.join(HERE, 'GremlinBuild.cs')), ...own].join('\n'))} ${enginePath ?? ''} ${scenes.join('|')}\n${stateOf(PARTS.map((p) => path.join(project, p)))}`;
  return shareCopy(copyOf(project), state, log, (copy) => makeCopy(project, copy, enginePath, log, scenes));
}
export const looks = (project) => stateOf(PARTS.map((p) => path.join(project, p))); // changes when the project changes
const copyOf = (project) => path.join(os.tmpdir(), 'gremlin', `${path.basename(project)}-${hash(path.resolve(project)).toString(16)}`);

function makeCopy(project, copy, enginePath, log, scenes) {
  const exe = findUnity(project, enginePath);
  const own = fs.readdirSync(path.join(HERE, 'Gremlin')).map((f) => [f, read(path.join(HERE, 'Gremlin', f))]), builder = read(path.join(HERE, 'GremlinBuild.cs'));
  const list = path.join(copy, 'gremlin-files.json'), version = hash(read(fileURLToPath(import.meta.url)));
  const known = fs.existsSync(list) ? JSON.parse(read(list)) : {}, before = known.version === version ? known.files : {}, now = {};
  let changed = 0;
  for (const part of PARTS) changed += mirror(project, copy, before, now, part);
  for (const f of Object.keys(known.files ?? {})) if (!(f in now)) { fs.rmSync(path.join(copy, f), { force: true }); changed++; }
  fs.writeFileSync(list, JSON.stringify({ version, files: now }));
  for (const [f, text] of own) changed += write(path.join(copy, 'Assets', 'Gremlin', f), text);
  changed += write(path.join(copy, 'Assets', 'GremlinEditor', 'Editor', 'GremlinBuild.cs'), builder);
  // The build changes a few settings, so remember what they were made from.
  const settings = read(path.join(project, 'ProjectSettings', 'ProjectSettings.asset'));
  if (write(path.join(copy, 'GremlinSettings.txt'), settings)) { changed++; fs.writeFileSync(path.join(copy, 'ProjectSettings', 'ProjectSettings.asset'), settings); }
  // Built-in modules that the bridge needs. These come with Unity, so nothing is downloaded.
  const manifest = JSON.parse(read(path.join(project, 'Packages', 'manifest.json')));
  for (const m of ['physics', 'physics2d', 'animation', 'tilemap', 'audio', 'particlesystem', 'ui']) manifest.dependencies[`com.unity.modules.${m}`] ??= '1.0.0';
  for (const [k, v] of Object.entries(manifest.dependencies)) if (v.startsWith('file:') && !path.isAbsolute(v.slice(5))) manifest.dependencies[k] = `file:${path.resolve(project, 'Packages', v.slice(5)).replaceAll('\\', '/')}`;
  changed += write(path.join(copy, 'Packages', 'manifest.json'), JSON.stringify(manifest, null, 2));

  const file = process.platform === 'darwin' ? 'game.app' : process.platform === 'win32' ? 'game.exe' : 'game', built = path.join(copy, 'GremlinBuild', file), stamp = path.join(copy, '.gremlin-copy'), made = JSON.stringify(scenes);
  if (changed || !fs.existsSync(built) || !fs.existsSync(stamp) || read(stamp) !== made) {
    log(fs.existsSync(path.join(copy, 'Library')) ? 'Building the Unity project...' : 'Building the Unity project. The first time can take a few minutes...');
    fs.rmSync(stamp, { force: true });
    const text = path.join(copy, 'gremlin-build.log');
    const r = spawnSync(exe, ['-batchmode', '-nographics', '-quit', '-projectPath', copy, '-executeMethod', 'GremlinBuild.Run', '-gremlinOut', built, '-gremlinLevels', scenes.join('|'), '-logFile', text], { timeout: 1800000 });
    if (r.error) throw r.error;
    if (r.status !== 0) {
      const said = [...new Set(read(text).split(/\r?\n/).filter((l) => /error CS\d+|^Error|build failed|Fatal|No valid Unity Editor license/i.test(l)))].slice(0, 12);
      throw new Error(`Unity could not build the project.\n${said.join('\n')}\nFull log: ${text}`);
    }
    fs.writeFileSync(stamp, made);
  }
  const names = [], scripts = [];
  const look = (dir) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { if (f.isDirectory()) look(path.join(dir, f.name)); else if (f.name.endsWith('.cs')) scripts.push([f.name.slice(0, -3), read(path.join(dir, f.name))]); else if (f.name.endsWith('.asmdef')) names.push(JSON.parse(read(path.join(dir, f.name)).replace(/^\uFEFF/, '')).name); } };
  look(path.join(copy, 'Assets'));
  const pickups = pickupsOf(scripts.filter(([n]) => !n.startsWith('Gremlin')), /\bOnTriggerEnter(2D)?\b/, /\bDestroy\s*\(\s*(this\.)?gameObject\b|\bgameObject\.SetActive\s*\(\s*false\b/);
  const latches = latchesOf(scripts.filter(([n]) => !n.startsWith('Gremlin') && !pickups.includes(n)), /\bOnTriggerEnter(2D)?\b/, /\bbool\s+(\w+)\s*(?:=\s*false\s*)?;/g);
  return { latches, grows: scripts.some(([n, s]) => !n.startsWith('Gremlin') && /\bAddComponent\b/.test(s)), pickups, counters: countersOf(pickups).map((n) => n.replaceAll('_', '')), exe: process.platform === 'darwin' ? path.join(built, 'Contents/MacOS', fs.readdirSync(path.join(built, 'Contents/MacOS'))[0]) : built, copy, assemblies: names.filter((n) => n !== 'Gremlin'), axes: axes(project) };
}

// The buttons set up under Project Settings > Input Manager.
function axes(project) {
  const file = path.join(project, 'ProjectSettings', 'InputManager.asset');
  if (!fs.existsSync(file) || !read(file).startsWith('%YAML')) return [];
  return read(file).split(/^ {2}- serializedVersion:.*$/m).slice(1).map((part) => {
    const get = (k) => new RegExp(`^ +${k}: *(.*)$`, 'm').exec(part)?.[1].trim() ?? '';
    return { type: get('type'), name: get('m_Name'), minus: [get('negativeButton'), get('altNegativeButton')].filter(Boolean), plus: [get('positiveButton'), get('altPositiveButton')].filter(Boolean), gravity: Math.min(Number(get('gravity')) || 0, 1e6), sensitivity: Math.min(Number(get('sensitivity')) || 0, 1e6), snap: get('snap') === '1', invert: get('invert') === '1' };
  }).filter((a) => a.name);
}

export const mainLevel = (project) => [...read(path.join(project, 'ProjectSettings', 'EditorBuildSettings.asset')).matchAll(/- enabled: 1\r?\n\s+path: (.*)/g)][0]?.[1].trim();

// Unity games are driven through the keyboard. Almost every one uses these keys.
// Other keys that the scripts ask for, such as LeftShift, are pressed too.
export function guessKeys(project) {
  const keys = { left: 'a', right: 'd', up: 'w', down: 's', jump: 'space' }, count = new Map(), stops = [], dir = path.join(project, 'Assets');
  const usual = /^(a|d|w|s|space|(left|right|up|down)arrow|escape|return|keypad.*|tab|p|r|m|h|alpha\d|f\d+|backquote|backspace|delete|mouse\d|joystick.*|none|.*(alt|command|windows))$/i;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []) {
    if (!f.endsWith('.cs') || /(^|[\\/])(Editor|Tests?|Plugins)[\\/]/.test(f)) continue;
    const text = read(path.join(dir, f));
    // The script that stops time probably also reads the pause button.
    if (/\btimeScale\s*=/.test(text)) stops.push(...text.matchAll(/\b(?:KeyCode\.(P|Escape)\b|\b(p|escape)Key\b)/g));
    for (const [, k] of text.matchAll(/\bKeyCode\.(\w+)/g)) if (!usual.test(k)) count.set(k.toLowerCase(), (count.get(k.toLowerCase()) ?? 0) + 1);
  }
  if (stops.length) keys.pause = (stops.find((m) => /^p$/i.test(m[1] ?? m[2])) ?? stops[0]).slice(1).find(Boolean).toLowerCase();
  const extra = [...count].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 2);
  return extra.length ? { ...keys, extra } : keys;
}

// Every key the player could have to press: the usual ones, those in the Input Manager, and those that a script or an action map asks for.
export function candidates(project) {
  const dir = path.join(project, 'Assets'), out = ['a', 'd', 'w', 's', 'space', 'leftarrow', 'rightarrow', 'uparrow', 'downarrow'];
  out.push(...axes(project).flatMap((a) => [...a.minus, ...a.plus]).map((k) => ({ left: 'leftarrow', right: 'rightarrow', up: 'uparrow', down: 'downarrow' })[k] ?? k.replaceAll(' ', '')).filter((k) => k && !/mouse|joystick/.test(k)));
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []) {
    if (/(^|[\\/])(Editor|Tests?|Plugins)[\\/]/.test(f)) continue;
    if (f.endsWith('.cs')) { const text = read(path.join(dir, f)); out.push(...[...text.matchAll(/\bKeyCode\.(\w+)/g)].map((m) => m[1].toLowerCase()), ...[...text.matchAll(/\.(\w+)Key\b/g)].map((m) => m[1].toLowerCase())); }
    if (f.endsWith('.inputactions')) out.push(...[...read(path.join(dir, f)).matchAll(/<Keyboard>\/(\w+)/g)].map((m) => m[1].toLowerCase()));
  }
  return [...new Set(out)].filter((k) => !/^(none|mouse|joystick|any)/.test(k));
}

let files = 0;
export const fast = 2; // how much faster a screen to compare with

// The size of the game's own window, but not larger than needed to see everything.
const windowOf = (copy) => { const text = read(path.join(copy, 'ProjectSettings', 'ProjectSettings.asset')), get = (k, other) => Number(new RegExp(`^  defaultScreen${k}: (\\d+)`, 'm').exec(text)?.[1]) || other, w = get('Width', 1280), h = get('Height', 720), f = Math.min(1, 1280 / w); return [Math.round(w * f), Math.round(h * f)]; };
// `draw`: really draw the game (into memory, there is no window), so that pictures can be taken.
export function launcher({ exe, copy, assemblies, axes, pickups, latches, counters, grows }, setup, tps, fps, draw = false) {
  return (port) => {
    const id = `${process.pid}-${port}-${files++}`, file = path.join(os.tmpdir(), 'gremlin', `setup-${id}.json`), text = path.join(os.tmpdir(), 'gremlin', `log-${id}.txt`);
    throwAway(file, text);
    fs.writeFileSync(file, JSON.stringify({ ...setup, fps, assemblies, axes, pickups, latches, counters, grows, debug: process.env.GREMLIN_DEBUG, ...(draw && { draw: windowOf(copy) }) }));
    const child = spawn(exe, ['-batchmode', ...(draw ? ['-screen-width', String(windowOf(copy)[0]), '-screen-height', String(windowOf(copy)[1])] : ['-nographics']), '-job-worker-count', '1', '-logFile', text, '--gremlin', String(port), file], { cwd: copy, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    const add = (d) => { said = (said + d).slice(-8000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const output = () => { try { return said + read(text).slice(-8000); } catch { return said; } };
    return { child, output, cleanup: () => { setTimeout(() => { for (const f of [file, text]) try { fs.unlinkSync(f); } catch {} }, 500).unref(); } };
  };
}

// Unity only says which method went wrong, as in "HUD.ShowHearts (System.Int32 current) (at <65b660cd>:0)".
// Look up where that is in the project.
export function sourceOf(project) {
  let files;
  return (at) => {
    const m = /^(?:[\w.]+\.)?(\w+)(?:[+/](?:<(\w+)>[\w|]*)?(?:\w+)?)?[.:](\w+|<\w+>\w*)\s*\(/.exec(at), name = m && (m[2] ?? m[3].replace(/^<(\w+)>.*/, '$1'));
    if (!m) return at;
    files ??= fs.readdirSync(path.join(project, 'Assets'), { recursive: true }).filter((f) => f.endsWith('.cs')).map((f) => ({ name: `Assets/${f.replaceAll('\\', '/')}`, text: read(path.join(project, 'Assets', f)) }));
    for (const { name: file, text } of files) {
      if (!new RegExp(`\\b(?:class|struct)\\s+${m[1]}\\b`).test(text)) continue;
      const i = text.search(new RegExp(`[\\w>\\]?]\\s+${name}\\s*\\([^;]*?\\)\\s*(?:\\{|=>)`));
      return i < 0 ? `${m[1]} in ${file}` : `${name} in ${file}:${text.slice(0, i + 1).split('\n').length}`;
    }
    return at;
  };
}
