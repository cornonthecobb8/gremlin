// Does the character still look right? This works without any pictures: the engine says where every part of the character is,
// which picture it shows, its color, and whether it can be seen at all. What only eyes can judge is for the reviewer (docs/REVIEW.md).
import { FRESH } from './actions.js';
import { fullPath } from './explore.js';

const pack = (list) => { const out = []; for (const a of list) if (out.length && out.at(-1)[0] === a) out.at(-1)[1]++; else out.push([a, 1]); return out; };

// How different are two looks? 0 is the same. Another picture, or a part that is gone, counts as very different.
export function apart(a, b) {
  if (a.words !== b.words || a.numbers.length !== b.numbers.length) return 9;
  let most = 0;
  for (let i = 0; i < a.numbers.length; i++) most = Math.max(most, Math.abs(a.numbers[i] - b.numbers[i]));
  return most;
}

export async function looks(x) {
  const { d, seen } = x, { info } = d, tps = info.tps, found = [], L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`;
  let used = 0;
  if (!d.probe || seen.crash) return { found, used }; // (web games cannot say what the character looks like, so nothing is found there)
  const debug = (...a) => process.env.GREMLIN_DEBUG && console.error('LOOKS', info.level, ...a), hold = (a, s) => Array(Math.max(1, Math.round(s * tps))).fill(a), press = (a, s) => { const out = hold(a, s); out[0] += FRESH; return out; };
  const watch = async (actions, pokes) => {
    try { const r = await d.probe({ acts: pack(actions), watch: ['@pose', '@feet'], pokes }); used += r.ticks; return r.trouble ? null : r.watched.map(([pose, at]) => ({ pose: Array.isArray(pose?.numbers) ? pose : null, at })); } catch { return null; }
  };
  const add = (type, title, detail, actions) => { found.push({ type, severity: 'medium', level: info.level, title, detail, evidence: {}, actions }); };

  // What does it look like when nothing happens?
  const still = await watch(hold(0, 4)), calm = still?.slice(Math.round(tps * 0.5)).map((t) => t.pose).filter(Boolean);
  if (!calm?.length || calm.length < tps * 3 || !(calm[0].numbers.length || calm[0].words)) return { found, used };
  const like = (poses) => poses.some((p) => calm.some((q) => apart(p, q) < 0.05));
  const feet = still[Math.round(tps * 0.5)].at;

  // Legs go back and forth, or one picture follows another. Leaning forward once is not an animation that could stop.
  const steps = (list) => {
    if (new Set(list.map((p) => p.words)).size > 2) return true;
    return list[0].numbers.some((_, i) => { let up = 0, down = 0; for (let k = 1; k < list.length; k++) { const by = (list[k].numbers[i] ?? 0) - (list[k - 1].numbers[i] ?? 0); if (by > 0) up += by; else down -= by; } return Math.min(up, down) > 0.05; });
  };

  // ---- running for a while: the animation has to go on ----
  for (const m of info.moves.filter((q) => q.straight).slice(0, 2)) {
    // Put the player back again and again, because floors end.
    const pokes = Array.from({ length: 11 }, (_, i) => [Math.round((0.5 + (i + 1) * 0.35) * tps), { place: feet }]), acts = [...hold(0, 0.5), ...press(m.i, 4)], t = await watch(acts, pokes);
    if (!t || t.some((q) => !q.pose || !q.at)) continue;
    const part = (from, to) => t.slice(Math.round((0.5 + from) * tps), Math.round((0.5 + to) * tps)).map((q) => q.pose), changes = (list) => list.slice(1).filter((p, i) => apart(p, list[i]) > 0.002).length;
    const early = steps(part(0, 1.2)), late = changes(part(2.2, 3.9)), moved = t.slice(1).filter((q, i) => i > tps * 2.5 && Math.hypot(...q.at.map((v, k) => v - t[i].at[k])) > 0.005 * info.unit).length;
    debug('run', m.name, 'early', early, 'late', late, 'moved', moved);
    if (early && late === 0 && moved > tps * 0.8) { add('frozen-animation', `The running animation stops on ${L}`, 'While the player keeps running, the character is animated at first and then freezes in one pose. The animation probably does not loop, or is not started again.', acts); break; }
  }

  // ---- after a jump, and after dying: back to normal ----
  const jump = info.actions.indexOf('jump');
  if (jump > 0) {
    const acts = [...hold(0, 0.5), ...press(jump, 0.25), ...hold(0, 5)], t = await watch(acts), end = t?.slice(-Math.round(tps * 2.5)), up = t && Math.max(...t.map((q) => (q.at ? Math.abs(q.at[1] - feet[1]) : 0)));
    const back = end?.every((q) => q.pose && q.at && Math.hypot(...q.at.map((v, k) => v - feet[k])) < 0.3 * info.unit), odd = back && up > 0.3 * info.unit && !like(end.map((q) => q.pose));
    debug('jump', 'landed', back, 'odd', odd);
    if (odd) add('stuck-look', `The character does not look normal again after a jump on ${L}`, 'After landing and standing still for several seconds, the character still looks different from how it stood there before the jump. An animation, a color or a size is probably not set back.', acts);
  }
  const death = [seen.fall, ...[...seen.endings.values()]].filter((n) => n?.actions).sort((a, b) => a.ticks - b.ticks)[0];
  if (death && !found.some((f) => f.type === 'stuck-look')) { // (often the same mistake)
    const acts = [...fullPath(death), ...hold(0, 7)], t = await watch(acts), end = t?.slice(-Math.round(tps * 3)), calmNow = end?.every((q) => q.pose && q.at && Math.hypot(...q.at.map((v, k) => v - end[0].at[k])) < 0.05 * info.unit), odd = calmNow && !like(end.map((q) => q.pose));
    debug('death', 'standing', calmNow, 'odd', odd);
    if (odd) add('stuck-look', `The character does not look normal again after dying on ${L}`, 'After coming back to life and standing still for several seconds, the character still looks different from how it did at the start: another pose, color, size, or parts that cannot be seen.', acts);
  }
  return { found, used };
}
