// Does anything stay behind when a level starts again, or when the next one starts? Games often forget
// to put something back: a speed boost, a direction of the wind, an open door. So play the same inputs
// in a level that was just opened and in one that was reached by playing, and see if they part ways.
import { fullPath } from './explore.js';
import { plain } from './actions.js';

const NEAR = 3; // meters: moving things this close may be at another point of their round
const r1 = (n) => n.toFixed(1), at = (p) => `x ${r1(p.x)}, y ${r1(p.y)}, z ${r1(p.z)}`;

// Inputs up to the moment a level was loaded (tick `n`), letting go of everything just before, so that
// no button is still held when the new level begins.
export const upTo = (path, n) => [...path.slice(0, Math.max(0, n - 2)), 0, 0, 0, 0];

// `lead` ends when the level was just loaded. `d` plays it, `own` is a driver for the level it leads to.
// Returns null if the same inputs (`path`) do the same thing, or where they part ways.
export async function partWays(d, lead, own, path) {
  const tps = own.info.tps, out = [];
  // Platforms make some moments a bad choice, so begin at a few different ones.
  for (const pause of [0, 0.1, 0.25, 0.5]) {
    const w = await compare(d, lead, own, path, Math.round(pause * tps));
    if (process.env.GREMLIN_DEBUG) console.error('COMPARE', own.info.level, pause, typeof w === 'string' ? w : w.seconds);
    if (w === 'same') return null;
    if (w.path) out.push(w);
    if (out.length === 2) return out[0];
  }
  return null;
}

async function compare(d, lead, own, path, wait) {
  const tps = own.info.tps, movers = new Set(own.info.boxes.filter((b) => b.moving).map((b) => b.id)), pause = (n) => Array(Math.max(0, n)).fill(0);
  const r = await d.diary([...lead, ...pause(wait), ...path], { follow: true }), loads = r.diary.filter((n, i) => i && n[2] > r.diary[i - 1][2]), load = loads.filter((n) => n[0] <= lead.length).at(-1);
  if (r.crash || !r.steps?.length || !load) return 'the level was not loaded';
  const until = loads.find((n) => n[2] > load[2])?.[0] ?? Infinity, steps = new Map(r.steps.filter(([i]) => i < until).map(([i, x, y, z]) => [i - lead.length, { x, y, z }]));
  let best = null;
  // Loading takes a moment, so try a few ticks earlier and later.
  for (const late of [0, 1, 2, 3, 4]) {
    const t = (await own.run(0, [...pause(wait + late), ...path], { film: true })).ticks;
    for (let shift = -6; shift <= 8; shift++) {
      let k = Math.max(wait, 8);
      const a = t[k], b = steps.get(k + shift);
      if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 0.15) continue; // it has to begin at the same spot
      let end = '';
      for (; k < t.length && !end; k++) {
        const q = steps.get(k + shift);
        if (!q || t[k].events.some((e) => e.type === 'damage' || e.type === 'respawn')) end = 'cut short'; else if (Math.hypot(q.x - t[k].x, q.y - t[k].y, q.z - t[k].z) > 0.7) end = 'apart';
      }
      if (!end || k >= t.length - 3 || (end === 'cut short' && k > 5 * tps)) return 'same';
      if (!best || k > best.k) best = { k: k - 1, t, end, q: steps.get(k - 1 + shift), begin: wait + late };
    }
  }
  if (!best) return 'never at the same spot';
  if (best.end !== 'apart') return best.end;
  const { t, k, q, begin } = best, p = t[k], before = t.slice(Math.max(0, k - Math.round(tps * 0.7)), k + 1);
  // Platforms and enemies may simply be somewhere else by now.
  if (before.some((o) => movers.has(o.on) || o.film.boxes.some(([, x, y, z, w, h, dd]) => Math.hypot(Math.max(x - o.x, o.x - x - w, 0), Math.max(y - o.y, o.y - y - h, 0), Math.max(z - o.z, o.z - z - dd, 0)) < NEAR))) return 'near something that moves';
  // Something that was picked up earlier may let the player jump again in the air. That is usually meant.
  if (!p.on && q.y > p.y + 0.3 && before.slice(1).some((o, i) => !before[i].on && own.info.actions[plain(o.a)].includes('jump') && !own.info.actions[plain(before[i].a)].includes('jump'))) return 'an extra jump';
  return { seconds: Math.max(0, k - begin) / tps, normal: p, instead: q, path: [...lead, ...pause(wait), ...path.slice(0, Math.max(1, k - begin + 1))] };
}

export const apart = (w) => `The same buttons that take the player to ${at(w.normal)} in a fresh start lead to ${at(w.instead)} instead, ${r1(w.seconds)} seconds in`;

// Lose the level, let it start again, and compare.
export async function afterRestart(x) {
  const { d, seen } = x, { info } = d, tps = info.tps, L = info.name ? `Level ${info.level} (${info.name})` : `Level ${info.level}`, found = [];
  let used = 0;
  if (!d.diary || !seen.won || seen.crash) return { found, used };
  const wait = (s) => Array(Math.round(s * tps)).fill(0), win = fullPath(seen.won).slice(0, 15 * tps), checked = new Set();
  const add = (title, detail, path) => found.push({ type: 'leftover-restart', severity: 'high', level: info.level, title, detail, evidence: {}, actions: path, where: null });
  // What is on the screen shortly after the level was loaded, apart from numbers.
  const screen = async (path) => { const r = await d.diary([...path, ...wait(1.2)], { signs: true }); used += r.ticks ?? 0; const last = r.signs?.at(-1); return last && new Map(last[1].map(([name, text]) => [name, text.replace(/[\d.,:%/]+/g, '').trim()])); };
  let plain0 = null; // the same after dying without having done anything
  // The quickest way to die, and one that got further first, because more has happened by then.
  const deaths = [seen.busy, seen.fall, ...[...seen.wakes.values()].slice(-1)].filter(Boolean);
  for (const death of deaths) {
    const once = [...fullPath(death), ...wait(1.5)], all = [...once];
    if (once.length > 90 * tps) continue;
    const kill = seen.fall ? [...fullPath(seen.fall), ...wait(1.5)] : once;
    for (let i = 0; i < 6; i++) all.push(...kill);
    const r = await d.diary([...all, ...wait(3)]), first = r.diary[0], own = first?.[1];
    used += r.ticks ?? 0;
    if (r.crash || !first) continue;
    const loads = r.diary.filter((n, i) => i && n[2] > r.diary[i - 1][2] && n[1] === own);
    for (const load of new Set([loads[0], loads.at(-1)])) {
      if (!load || found.length) continue;
      const lead = upTo(all, load[0]), later = r.diary.filter((n) => n[2] === load[2] && n[0] <= load[0] + tps * 0.8).at(-1);
      if (lead.length > 180 * tps) continue;
      // Losing all lives and starting over should give everything back.
      const over = r.diary.some((n) => n[0] <= load[0] && Number.isFinite(n[4]) && n[4] <= 0);
      if (process.env.GREMLIN_DEBUG) console.error('RESTART', info.level, 'tick', load[0], 'health', first[3], later?.[3], 'lives', first[4], later?.[4], 'over', over);
      if (later && Number.isFinite(first[3]) && later[3] > 0 && later[3] < first[3] && !checked.has('health')) { checked.add('health'); add(`${L} starts again with too little health`, `After dying, the level starts again and the player has ${later[3]} health. In a fresh start it is ${first[3]}.`, lead); continue; }
      if (over && later && Number.isFinite(later[4]) && later[4] !== first[4]) { add(`${L} starts again with a different number of lives`, `After losing all lives, the level starts again with ${later[4]} lives. In a fresh start it is ${first[4]}.`, lead); continue; }
      if (death === seen.busy && seen.fall && !checked.has('screen')) {
        const now = await screen(lead), fresh = now && await screen([]);
        const odd = fresh ? [...now].filter(([name]) => !fresh.has(name)) : [];
        if (odd.length && !plain0) {
          const some = [...Array(8)].flatMap(() => kill), q = await d.diary([...some, ...wait(3)]), i = q.diary.find((n, k) => k && n[2] > q.diary[k - 1][2] && n[1] === own);
          used += q.ticks ?? 0;
          if (i) plain0 = await screen(upTo(some, i[0]));
        }
        if (process.env.GREMLIN_DEBUG) console.error('SCREEN', info.level, 'over', over, 'new', JSON.stringify(odd), 'also after a plain death', plain0 && odd.filter(([n]) => plain0.has(n)).length);
        const extra = plain0 ? odd.filter(([n]) => !plain0.has(n)) : [];
        if (extra.length) {
          checked.add('screen');
          const name = (n) => n.split('/').at(-1), what = extra.map(([n, text]) => (text ? `"${text}"` : name(n)));
          add(`${L} does not forget everything when it starts over`, `After the player had picked something up and lost, the level starts again, but the screen still shows ${what.slice(0, 3).join(' and ')}. In a fresh start it does not. So the game still thinks that something from before is there.`, lead);
          continue;
        }
      }
      const w = await partWays(d, lead, d, win);
      used += win.length * 20;
      if (w) add(`${L} plays differently after starting over`, `${apart(w)}. So something from before the level started again still has an effect.`, w.path);
    }
    if (found.length) break;
  }
  return { found, used };
}
