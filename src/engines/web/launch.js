// Games that are a web page: one HTML file with JavaScript that draws on a canvas. Nothing has to be installed
// and no browser is started. The page runs inside Node, on a pretend screen (see page.js).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BRIDGE = fileURLToPath(new URL('./bridge.js', import.meta.url));
const flags = ['--expose-internals', '--experimental-vm-modules', '--no-warnings', '--max-old-space-size=8192'];
const tempFile = (name, what) => { const file = path.join(os.tmpdir(), 'gremlin', name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(what)); return file; };

// Plays with the page for a moment to see which buttons it uses and how many levels it has.
export function scout(project, setup) {
  const page = path.join(project, setup.page ?? 'index.html');
  if (!fs.existsSync(page)) throw new Error(`There is no ${path.basename(page)} in ${project}. Set "page" to the name of the HTML file.`);
  const file = tempFile(`scout-${process.pid}-${Date.now()}.json`, { ...setup, project });
  try {
    const r = spawnSync(process.execPath, [...flags, BRIDGE, 'scout', file], { encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 }), line = /^GREMLIN (.*)$/m.exec(r.stdout ?? '')?.[1];
    if (process.env.GREMLIN_DEBUG && r.stderr) process.stderr.write(r.stderr);
    if (!line) throw new Error(`The page could not be started.\n${(r.stderr || r.error?.message || '').slice(-1500)}`);
    const got = JSON.parse(line);
    if (got.error) throw new Error(got.error);
    if (!got.reach && !setup.load) process.stderr.write(`Gremlin found ${got.levels} levels, but not how to go to one of them, so it only tests the first. Set "load" to the code that does it, such as "startLevel(n)".\n`);
    if (got.waits) process.stderr.write('Something in this game waits in an async function again and again (such as a loop with "await"). Gremlin cannot go back in time in there, so some findings may be missing. A timer or requestAnimationFrame does not have this problem.\n');
    return { keys: got.keys, scenes: Array.from({ length: got.reach || setup.load ? got.levels : 1 }, (_, i) => `level ${i + 1}`) };
  } finally { fs.rmSync(file, { force: true }); }
}

export const prepare = (project) => ({ project });
export const fast = 2; // a screen that draws twice as often
let files = 0;
export function launcher({ project }, setup, tps = 60, fps = tps, draw = false) {
  return (port) => {
    const file = tempFile(`setup-${process.pid}-${port}-${files++}.json`, { ...setup, project, tps, fps, ...(draw && { draw: true }) });
    const child = spawn(process.execPath, [...flags, BRIDGE, String(port), file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    const add = (d) => { text = (text + d).slice(-8000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    return { child, output: () => text, cleanup: () => { try { fs.unlinkSync(file); } catch {} } };
  };
}
