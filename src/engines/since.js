// Gets an earlier version of a game out of git, into a folder of its own. The project itself, and what git
// remembers about it, stay as they are: no checkout, no stash, no worktree.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const git = (dir, args, env) => { try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e8 }).trim(); } catch (e) { throw new Error(e.code === 'ENOENT' ? 'git is not installed, or cannot be found.' : `git says: ${String(e.stderr || e.message).trim().split('\n')[0]}`); } };

// `folder`: the part of the repository that is needed. Returns where it is now.
export function earlier(folder, ref) {
  if (ref.startsWith('-')) throw new Error(`"${ref}" is not a version. Use a commit, a branch or a tag, such as HEAD or HEAD~3.`);
  const inside = git(folder, ['rev-parse', '--show-prefix']).replace(/\/$/, ''), commit = git(folder, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]), tree = git(folder, ['rev-parse', '--verify', `${commit}:${inside}`]);
  // The same content always gets the same folder, so an engine has to prepare it only once.
  const to = path.join(os.tmpdir(), 'gremlin', 'since', `${path.basename(folder)}-${tree.slice(0, 12)}`), done = `${to}.done`;
  if (fs.existsSync(done) && fs.existsSync(to)) return { folder: to, commit };
  const part = `${to}.${process.pid}`, index = { GIT_INDEX_FILE: `${part}.index` };
  fs.mkdirSync(part, { recursive: true });
  try {
    git(folder, ['read-tree', tree], index);
    git(git(folder, ['rev-parse', '--show-toplevel']), ['checkout-index', '-a', '-f', `--prefix=${part.replaceAll('\\', '/')}/`], index);
    if (!fs.existsSync(to)) fs.renameSync(part, to);
    fs.writeFileSync(done, commit);
  } finally { for (const f of [part, `${part}.index`]) fs.rmSync(f, { recursive: true, force: true }); }
  return { folder: to, commit };
}
