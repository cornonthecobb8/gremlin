// Runs a file with experiments: export default async ({ level, claim, log }) => { ... }. See docs/REVIEW.md.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLevel } from './level.js';

export async function tryOut(game, file, { log = console.log, out } = {}) {
  const open = new Map(), claims = [];
  const level = async (name, { fps } = {}) => {
    const key = `${name} ${fps ?? ''}`;
    if (!open.has(key)) open.set(key, openLevel(game, String(name), { fps, out, onPicture: (made) => { const c = claims.at(-1); if (c && !c.done) c.notes.push(`picture: ${made}`); else log(`picture: ${made}`); } }));
    return open.get(key);
  };
  // `proof` is true when the experiment showed the problem, false when it did not, and null when it only measured something
  // (it returned nothing). A mistake in one experiment does not stop the rest.
  const claim = async (title, experiment) => {
    const t0 = Date.now(), c = { title, proof: null, notes: [] };
    claims.push(c);
    try { const r = await experiment((...a) => c.notes.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '))); const seen = r && typeof r === 'object' ? r.proof : r; c.proof = seen === undefined ? null : !!seen; if (r?.byHand) c.byHand = true; } catch (e) { c.error = e.message; }
    c.done = true;
    log(`${c.error ? 'BROKEN  ' : c.proof ? 'PROVEN  ' : c.proof === null ? 'MEASURED' : 'NOT SEEN'}  ${title}  (${((Date.now() - t0) / 1000).toFixed(1)}s)${c.error ? `\n    ${c.error}` : ''}${c.notes.map((n) => `\n    ${n.replaceAll('\n', '\n    ')}`).join('')}`);
    return c.proof;
  };
  try { const { default: run } = await import(pathToFileURL(path.resolve(file)).href); await run({ level, claim, measure: (title, experiment) => claim(title, async (note) => { await experiment(note); }), log, game }); } finally { for (const l of open.values()) (await l.catch(() => null))?.close(); }
  return claims;
}
