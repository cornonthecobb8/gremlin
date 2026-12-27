import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
export async function gremlin(...args) {
  try { const r = await run(process.execPath, ['src/cli.js', ...args], { maxBuffer: 1e8 }); return { code: 0, ...r }; } catch (e) { return e; }
}
export function tempDir(test) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gremlin-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
export const check = (game, out, runs = 100) => gremlin('test', game, '--runs', String(runs), '--out', out, '--json');
export const types = (r) => { if (r.code === 2) throw new Error(r.stderr); return JSON.parse(r.stdout).findings.map((f) => f.type).sort(); };
