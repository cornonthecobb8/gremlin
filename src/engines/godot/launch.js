// Finds Godot, makes a private copy of the project, and starts it without a window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash } from '../../rng.js';
import { countersOf, latchesOf, pickupsOf } from '../pickups.js';
import { discard, shareCopy, stateOf, throwAway } from '../lock.js';

const HELPERS = ['gremlin_timers.gd', 'gremlin_tween.gd', 'gremlin_timer.gd'];
const BRIDGE = fileURLToPath(new URL('./bridge.gd', import.meta.url));

// The private copy uses timers and animations that can be saved, and shelves nodes instead of deleting
// them, so that they can come back. See gremlin_timers.gd. Anything less common than these is left alone.
export function ownScript(source) {
  const who = String.raw`(?<![\w.$%/\])"'])([\w.$%/]+(?:\([^()\n]*\))?)`;
  const text = source
    .replace(/((?:\w+\.)?get_tree\(\))\.create_timer\(/g, 'GremlinTimers.make($1, ')
    .replace(/((?:\w+\.)?get_tree\(\))\.(?=(?:reload_current_scene|change_scene_to_file|change_scene_to_packed)\b)/g, 'GremlinTimers.moving_on($1).')
    .replace(new RegExp(`${who}\\.create_tween\\(\\)`, 'g'), 'GremlinTimers.tween($1)')
    .replace(/(?<![\w."'&^])create_tween\(\)/g, 'GremlinTimers.tween(self)')
    .replace(new RegExp(`${who}\\.queue_free\\(\\)`, 'g'), 'GremlinTimers.gone($1)')
    .replace(/(?<![\w."'&^])queue_free\(\)/g, 'GremlinTimers.gone(self)')
    .replace(/(?<![\w."'&^])queue_free(?![\w("'])/g, 'GremlinTimers.gone.bind(self)')
    .replace(new RegExp(`${who}\\.is_queued_for_deletion\\(\\)`, 'g'), 'GremlinTimers.is_leaving($1)')
    .replace(/(?<![\w."'&^])is_queued_for_deletion\(\)/g, 'GremlinTimers.is_leaving(self)')
    .replace(/(?<![\w."'&^])is_instance_valid\(/g, 'GremlinTimers.valid(')
    // Luck would make every attempt different.
    .replace(/(?<![\w."'&^])RandomNumberGenerator\.new\(\)/g, 'GremlinTimers.rng()')
    .replace(/(?<![\w"'&^])(?:\w+\.)?randomize\(\)/g, 'pass');
  // Where a real animation or timer may be left, a variable has to be able to hold either kind.
  const mixed = /\bcreate_(tween|timer)\(/.test(text), type = (own) => (_, before) => before + (mixed ? 'RefCounted' : own);
  return text
    .replace(/(:\s*|->\s*|\b(?:as|is|is not)\s+|Array\[)Tween\b(?!\s*\.)/g, type('GremlinTween'))
    .replace(/(:\s*|->\s*|\b(?:as|is|is not)\s+)(?:Property|Callback|Interval|Method|Subtween)Tweener\b/g, type('GremlinTween.Part'))
    .replace(/(:\s*|->\s*|\b(?:as|is|is not)\s+|Array\[)SceneTreeTimer\b/g, type('GremlinTimer'));
}

export function findGodot(given) {
  for (const p of [given, process.env.GODOT]) if (p) { if (fs.existsSync(p)) return p; throw new Error(`There is no Godot at ${p}.`); }
  const home = os.homedir(), dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(home, 'Desktop', 'Godot'), path.join(home, 'Godot'), path.join(home, 'Downloads'), 'C:/Program Files/Godot', 'C:/Godot', '/Applications/Godot.app/Contents/MacOS'];
  const found = [];
  for (const d of dirs) { try { for (const f of fs.readdirSync(d)) if (/^godot(\d|_v[4-9]|\.exe$|$)/i.test(f) && !/\.(zip|tpz|txt)$/i.test(f)) found.push(path.join(d, f)); } catch {} }
  // On Windows the console version is the one that prints errors.
  found.sort((a, b) => /console/i.test(b) - /console/i.test(a));
  if (!found.length) throw new Error('Could not find Godot 4. Set "enginePath" in the setup file, or the GODOT environment variable.');
  return found[0];
}

const SKIP = new Set(['.git', '.godot', 'node_modules', '.claude', '.vs', '.vscode', '.idea']);

// Copy only what changed since last time. The original project is never written to.
// Godot rewrites some of its own files in the copy, so `before` says what was copied, not the copy itself.
function mirror(from, to, before, now, at = '') {
  let n = 0;
  fs.mkdirSync(path.join(to, at), { recursive: true });
  for (const f of fs.readdirSync(path.join(from, at))) {
    const rel = at ? `${at}/${f}` : f, a = path.join(from, rel), b = path.join(to, rel);
    if (SKIP.has(f) || rel === 'project.godot' || HELPERS.includes(rel)) continue;
    const s = fs.statSync(a);
    if (s.isDirectory()) { n += mirror(from, to, before, now, rel); continue; }
    now[rel] = `${s.size} ${s.mtimeMs}`;
    if (before[rel] === now[rel] && fs.existsSync(b)) continue;
    if (f.endsWith('.gd')) fs.writeFileSync(b, ownScript(fs.readFileSync(a, 'utf8'))); else fs.copyFileSync(a, b);
    n++;
  }
  return n;
}

const VERSION = () => hash(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') + HELPERS.map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join(''));
export function prepare(project, enginePath, log = () => {}) {
  if (!fs.existsSync(path.join(project, 'project.godot'))) throw new Error(`There is no project.godot in ${project}.`);
  return shareCopy(copyOf(project), `${VERSION()} ${enginePath ?? ''}\n${stateOf([project], (f) => SKIP.has(f))}`, log, (copy) => makeCopy(project, copy, enginePath, log));
}
export const looks = (project) => stateOf([project], (f) => SKIP.has(f)); // changes when the project changes
const copyOf = (project) => path.join(os.tmpdir(), 'gremlin', `${path.basename(project)}-${hash(path.resolve(project)).toString(16)}`);

function makeCopy(project, copy, enginePath, log) {
  const exe = findGodot(enginePath);
  // Start over if the copy was made by a different version of this file.
  const list = path.join(copy, 'gremlin-files.json'), version = VERSION();
  let known = {};
  try { known = JSON.parse(fs.readFileSync(list, 'utf8')); } catch { /* there is no copy yet */ }
  if (known.version !== version) discard(copy);
  const before = known.version === version ? known.files : {}, now = {};
  let changed = mirror(project, copy, before, now);
  for (const f of Object.keys(before)) if (!(f in now)) { fs.rmSync(path.join(copy, f), { force: true }); changed++; }
  const settings = path.join(copy, 'project.godot'), old = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : '';
  // Another test may be loading these right now, so leave them alone if they are fine.
  for (const f of HELPERS) {
    const text = fs.readFileSync(new URL(f, import.meta.url), 'utf8'), to = path.join(copy, f);
    if (!fs.existsSync(to) || fs.readFileSync(to, 'utf8') !== text) fs.writeFileSync(to, text);
  }
  // Give the copy its own save folder, so a test never touches the player's real saves.
  let text = fs.readFileSync(path.join(project, 'project.godot'), 'utf8').replace(/^config\/(use_custom_user_dir|custom_user_dir_name)=.*\r?\n/gm, '');
  if (!/^\[application\]/m.test(text)) text += '\n[application]\n';
  text = text.replace(/^\[application\][^\n]*\n/m, (m) => `${m}config/use_custom_user_dir=true\nconfig/custom_user_dir_name="gremlin-test/${path.basename(copy)}"\n`);
  // A window that is drawn for pictures should never take the keyboard away from anybody.
  text = text.replace(/^window\/size\/no_focus=.*\r?\n/gm, '');
  text = /^\[display\]/m.test(text) ? text.replace(/^\[display\][^\n]*\n/m, (m) => `${m}\nwindow/size/no_focus=true\n`) : `${text}\n[display]\n\nwindow/size/no_focus=true\n`;
  // Many copies run at once, so each one should stay on a single thread.
  text = text.replace(/^worker_pool\/max_threads=.*\r?\n/gm, '');
  if (!/^\[threading\]/m.test(text)) text += '\n[threading]\n\n';
  text = text.replace(/^\[threading\][^\n]*\n/m, (m) => `${m}\nworker_pool/max_threads=1\n`);
  if (text !== old) fs.writeFileSync(settings, text);
  if (changed || text !== old || !fs.existsSync(path.join(copy, '.godot'))) {
    log('Preparing the Godot project...');
    const r = spawnSync(exe, ['--headless', '--path', copy, '--import'], { encoding: 'utf8', timeout: 300000 });
    if (r.error) throw r.error;
  }
  fs.writeFileSync(list, JSON.stringify({ version, files: now })); // last, so a copy that was cut short is made again
  return { exe, copy, ...habitsOf(copy) };
}

// What the game's scripts change on their nodes, so that saved moments include it.
const BY_HAND = { groups: /\b(add_to|remove_from)_group\b/, meta: /\b(set|remove)_meta\b/, exceptions: /_collision_exception_with\b/ };
export function habitsOf(copy) {
  const touched = new Set(), traits = new Set(), scripts = [], look = (at) => {
    for (const f of fs.readdirSync(at, { withFileTypes: true })) {
      if (f.isDirectory()) { if (!SKIP.has(f.name)) look(path.join(at, f.name)); continue; }
      if (!f.name.endsWith('.gd') || HELPERS.includes(f.name)) continue;
      const file = path.join(at, f.name), text = fs.readFileSync(file, 'utf8');
      scripts.push([f.name.slice(0, -3), text, `res://${path.relative(copy, file).replaceAll('\\', '/')}`]);
      for (const [k, re] of Object.entries(BY_HAND)) if (re.test(text)) traits.add(k);
      for (const m of text.matchAll(/(?:\.|^[ \t]*)([a-z]\w*)(?:[.:][xyz]|\.size)?[ \t]*[-+*/]?=(?!=)/gm)) touched.add(m[1]);
      for (const m of text.matchAll(/tween_property\([^"\n]*"([a-z]\w*)/g)) touched.add(m[1]);
      for (const m of text.matchAll(/\bset(?:_deferred)?\(&?"([a-z]\w*)"/g)) touched.add(m[1]);
    }
  };
  look(copy);
  const looks = /^(global_|z_|y_sort|light_|texture|region|frame|speed_scale|volume|pitch|autoplay|show_behind|clip_|offset$|zoom$|limit_|smoothing|drag_|position_smoothing)/;
  const found = pickupsOf(scripts, /\b(body|area)_(shape_)?entered\b/, /\bqueue_free\b|GremlinTimers\.gone\b/);
  const latches = latchesOf(scripts.filter(([n]) => !found.includes(n)), /\b(body|area)_(shape_)?entered\b/, /^var (\w+)(?:\s*:\s*bool)?\s*:?=\s*false\b/gm);
  return { latches, pickups: scripts.filter(([n]) => found.includes(n)).map((s) => s[2]), counters: countersOf(found), touched: [...touched].filter((n) => !looks.test(n)).sort(), traits: [...traits].sort() };
}

export const mainLevel = (project) => /^run\/main_scene="(.*)"/m.exec(fs.readFileSync(path.join(project, 'project.godot'), 'utf8'))?.[1];

// Which of the project's buttons moves which way, judging by their names.
export function guessKeys(project) {
  const names = input(project), out = {};
  const pick = (...res) => { for (const re of res) { const n = names.find((x) => re.test(x)); if (n) return n; } };
  const has = names.some((n) => /left/i.test(n));
  out.left = pick(/^(move|walk|go|player|p1)?[_ -]?left$/i, /left/i) ?? 'ui_left';
  out.right = pick(/^(move|walk|go|player|p1)?[_ -]?right$/i, /right/i) ?? 'ui_right';
  out.up = pick(/^(move|walk|go|player|p1)?[_ -]?(up|forwards?)$/i, /forward/i, /(^|[_ -])up$/i) ?? (has ? undefined : 'ui_up');
  out.down = pick(/^(move|walk|go|player|p1)?[_ -]?(down|backwards?|back)$/i, /back/i, /(^|[_ -])down$/i) ?? (has ? undefined : 'ui_down');
  out.jump = pick(/^jump$/i, /jump/i) ?? 'ui_accept';
  const extra = names.filter((n) => !Object.values(out).includes(n) && /dash|pound|slam|stomp|sprint|roll|slide|glide|grab|grapple|boost|interact|attack|(^|[_ -])(use|run|action|special)$/i.test(n)).slice(0, 2);
  if (extra.length) out.extra = extra;
  const pause = names.find((n) => /^(ui_)?pause/i.test(n)) ?? names.find((n) => /pause/i.test(n));
  if (pause) out.pause = pause;
  return out;
}

const input = (project) => { // the button names the project defines
  const text = fs.readFileSync(path.join(project, 'project.godot'), 'utf8'), part = text.split(/^\[input\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
  return [...part.matchAll(/^"?([\w.\- ]+)"?=\{/gm)].map((m) => m[1]);
};

// Every button the player could have: the project's own, those that every Godot project has, and keys that a script asks for.
export function candidates(project) {
  const text = [], look = (at) => { for (const f of fs.readdirSync(at, { withFileTypes: true })) { if (f.isDirectory()) { if (!SKIP.has(f.name)) look(path.join(at, f.name)); } else if (/\.(gd|cs)$/.test(f.name)) text.push(fs.readFileSync(path.join(at, f.name), 'utf8')); } };
  look(project);
  const all = text.join('\n');
  return [...new Set([...input(project).filter((n) => !/^ui_/.test(n) || all.includes(n)), ...['ui_left', 'ui_right', 'ui_up', 'ui_down', 'ui_accept'].filter((n) => all.includes(n)), ...[...all.matchAll(/\bKEY_([A-Z0-9]+)\b/g)].map((m) => `key:${m[1][0]}${m[1].slice(1).toLowerCase()}`)])];
}

const ownTicks = (project) => Number(/^common\/physics_ticks_per_second=(\d+)/m.exec(fs.readFileSync(path.join(project, 'project.godot'), 'utf8'))?.[1] ?? 60);

let files = 0;
export const fast = 2; // Godot can draw this many frames for every tick, to see if the game minds
// The size of the game's own window, so that everything on the screen is where the player sees it.
const windowOf = (copy) => { const text = fs.readFileSync(path.join(copy, 'project.godot'), 'utf8'), get = (k, other) => Number(new RegExp(`^window/size/${k}=(\\d+)`, 'm').exec(text)?.[1]) || other; return [get('window_width_override', get('viewport_width', 1152)), get('window_height_override', get('viewport_height', 648))]; };
// `draw`: really draw the game, in a window outside of the screen. Otherwise nothing is drawn, which is much faster.
export function launcher({ exe, copy, touched, traits, pickups, latches, counters }, setup, tps = ownTicks(copy), fps = tps, draw = false) {
  return (port) => {
    const file = path.join(os.tmpdir(), 'gremlin', `setup-${process.pid}-${port}-${files++}.json`);
    throwAway(file);
    fs.writeFileSync(file, JSON.stringify({ ...setup, ticks: tps, touched, traits, pickups, latches, counters, ...(draw && { draw: true }), ...(process.env.GREMLIN_DEBUG && { debug: true }) }));
    const child = spawn(exe, [...(draw ? ['--windowed', '--resolution', windowOf(copy).join('x'), '--position', '-12000,-12000', '--disable-vsync', '--audio-driver', 'Dummy'] : ['--headless']), '--path', copy, '--fixed-fps', String(fps), '--script', BRIDGE, '--', String(port), file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    const add = (d) => { text = (text + d).slice(-8000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    return { child, output: () => text, cleanup: () => { try { fs.unlinkSync(file); } catch {} } };
  };
}
