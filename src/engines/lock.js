// Two tests of the same project can start at the same moment (several agents, or several
// terminals). Only one of them may write the private copy; the others wait for it. And a copy that is
// being played is never changed: if the project was edited meanwhile, the new test gets another copy.
import fs from 'node:fs';
import path from 'node:path';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function withLock(copy, log, work) {
  const lock = `${copy}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let told = false;
  for (;;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EBUSY') throw e; }
    let pid = 0;
    try { pid = Number(fs.readFileSync(lock, 'utf8')); } catch { /* just released */ }
    if (pid && !alive(pid)) { fs.rmSync(lock, { force: true }); continue; }
    if (!told) { told = true; log('Waiting for another test of this project to finish preparing...'); }
    sleep(150);
  }
  try { return work(); } finally { fs.rmSync(lock, { force: true }); }
}

// What the project looks like now. When this changes, the copy has to change too.
export function stateOf(dirs, skip = () => false) {
  const out = [], look = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (skip(f.name)) continue;
      if (f.isDirectory()) look(p); else { const s = fs.statSync(p); out.push(`${p} ${s.size} ${s.mtimeMs}`); }
    }
  };
  for (const d of dirs) if (fs.existsSync(d)) look(d);
  return out.join('\n');
}

const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES']);

// Throws a copy away. Renaming it first works completely or not at all, so a copy that some
// other program still has open is never left half deleted.
export function discard(copy) {
  if (!fs.existsSync(copy)) return;
  const old = `${copy}.old-${process.pid}`;
  fs.renameSync(copy, old);
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 3 });
}

// Finds or makes a copy that looks like `state`, and marks it as in use for as long as this program runs.
export function shareCopy(base, state, log, make) {
  for (let n = 1; ; n++) {
    const copy = n === 1 ? base : `${base}-${n}`, users = `${copy}.users`, note = `${copy}.state`;
    const done = withLock(copy, log, () => {
      fs.mkdirSync(users, { recursive: true });
      let busy = false;
      for (const f of fs.readdirSync(users)) if (Number(f) !== process.pid) { if (alive(Number(f))) busy = true; else fs.rmSync(path.join(users, f), { force: true }); }
      const same = fs.existsSync(note) && fs.readFileSync(note, 'utf8') === state;
      if (busy && !same) return null;
      const mine = path.join(users, String(process.pid));
      fs.writeFileSync(mine, '');
      process.once('exit', () => { try { fs.rmSync(mine, { force: true }); } catch {} });
      if (!same) fs.rmSync(note, { force: true });
      let made;
      try { made = make(copy); } catch (e) {
        if (same || n > 5 || !IN_USE.has(e.code)) throw e;
        fs.rmSync(mine, { force: true });
        return null; // something else has it open
      }
      fs.writeFileSync(note, state);
      return { made };
    });
    if (done) return done.made;
  }
}

// Small files that are only needed while this program runs.
const litter = new Set();
process.once('exit', () => { for (const f of litter) try { fs.rmSync(f, { force: true }); } catch {} });
export const throwAway = (...files) => { for (const f of files) litter.add(f); };
