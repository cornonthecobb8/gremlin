// Tests one level from start to finish: explore, judge, then prove every finding.
import { explore } from './explore.js';
import { assess } from './assess.js';
import { deeper } from './deeper.js';
import { rules } from './rules.js';
import { layout } from './layout.js';
import { habits } from './habits.js';
import { looks } from './looks.js';
import { afterRestart } from './leftover.js';
import { fair } from './fair.js';
import { trials } from './trials.js';

const n2 = (x) => Math.round(x * 100) / 100;

export async function testLevel(open, { ticks, seed, together, order, fast, first, log = () => {} }) {
  let doing = '';
  const t0 = Date.now(), say = (what) => { doing = what.split(', now ').at(-1); log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s  ${what}`); };
  // Some steps take minutes. Say so, or it looks as if nothing happens any more.
  const clock = setInterval(() => log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s  still ${doing}`), 120000); clock.unref();
  say('exploring');
  const x = await explore(open, { ticks, seed, together }).catch((e) => { clearInterval(clock); throw e; });
  try {
    say(`${x.seen.won ? 'found a way to finish' : x.endless ? 'found no goal here, so it only explored; this took' : 'did not finish'} ${x.endless && !x.seen.won ? '' : 'after '} ${x.used.toLocaleString('en-US')} moves, now judging the jumps`);
    const { findings, summary, route } = await assess(x, seed, { first });
    say(`${summary.moves.toLocaleString('en-US')} moves so far, now checking what dying changes`);
    const more = await deeper(x, route, open, { ticks, seed, remote: together > 1 }), kept = [], clips = [];
    summary.unproven = 0; summary.doubtful = [];
    findings.push(...more.found); summary.moves += more.used;
    say('checking the rules most games share');
    const plain = await rules(x, open, { order, fast });
    findings.push(...plain.found); summary.moves += plain.used; Object.assign(summary, plain.summary);
    const look = await layout(x);
    findings.push(...look.found); summary.moves += look.used;
    for (const more of [await habits(x, { ticks, seed, remote: together > 1, known: findings }), await looks(x), await afterRestart(x), await fair(x, { ticks, seed }), await trials(x, open, { ticks, seed, remote: together > 1, summary })]) {
      // A place where the player is stuck for good is not also a place where only dying helps.
      const near = (f, g) => f.where && g.where && Math.hypot(f.where.x - g.where.x, f.where.z - g.where.z) < 6 && Math.abs(f.where.y - g.where.y) < 2;
      findings.push(...more.found.filter((f) => f.type !== 'dead-end' || !findings.some((g) => g.type === 'trap' && near(f, g)))); summary.moves += more.used;
    }
    // If people fail there because of a danger that they cannot see in time, then the jump itself is not the problem.
    const unseen = findings.filter((f) => f.type === 'unseen-danger' && f.where), beside = ({ x: a, y: b, z: c }, t) => Math.abs(b - t.y) < 5 && Math.max(t.x - a, a - t.x - t.w) < 6 && Math.max(t.z - c, c - t.z - t.d) < 6;
    for (const f of findings.filter((q) => q.type === 'unfair-jump' && q.evidence.to && unseen.some((u) => beside(u.where, q.evidence.to)))) findings.splice(findings.indexOf(f), 1);
    say('repeating every finding from the start');
    for (const f of findings) {
      // Play it again from the very start, with no snapshots. If it does not happen again, it is not reported.
      const film = await x.d.run(0, [...f.actions, ...Array(x.d.info.tps).fill(0)], { film: true });
      if (!proven(f, film) && !(f.type === 'script-error' && await later(x.d, f))) { summary.unproven++; summary.doubtful.push({ title: f.title, detail: f.detail }); if (process.env.GREMLIN_DEBUG) { const t = film.ticks[f.actions.length - 1]; console.error('UNPROVEN', x.d.info.level, f.type, f.title, JSON.stringify(f.where), 'now', t && [t.x, t.y, t.z].join(' ')); } continue; }
      kept.push(f); clips.push(clip(x.d.info, film.ticks, f.actions.length));
    }
    const finish = summary.path && clip(x.d.info, (await x.d.run(0, summary.path, { film: true })).ticks, summary.path.length);
    say('done');
    return { findings: kept, clips, summary, scene: x.d.info.scene, finish };
  } finally { clearInterval(clock); for (const d of x.crowd ?? [x.d]) d.close(); }
}

// Some errors only come after the goal or the last life, and a run ends there.
async function later(d, f) { return !!d.diary && errorIn(f, (await d.diary(f.actions)).errors); }
const errorIn = (f, errors) => (errors ?? []).some(([message, at]) => f.detail.startsWith(message) && f.detail.includes(at));
function proven(f, film) {
  if (f.type === 'crash') return !!film.crash;
  if (f.type === 'script-error') return errorIn(f, film.errors);
  if (!f.where || !f.actions.length) return true;
  const end = Math.min(f.actions.length, film.ticks.length), t = film.ticks[end - 1];
  return !!t && Math.hypot(t.x - f.where.x, t.y - f.where.y, t.z - f.where.z) < 0.6 && (AGAIN[f.type]?.(f.evidence, film.ticks.slice(0, end)) ?? true);
}

// Being in the same place is not enough for things that take one moment: the thing itself has to happen again.
const hurtNow = (_, ticks) => ticks.slice(-3).some((t) => t.events.some((e) => e.type === 'damage'));
const AGAIN = {
  'no-warning': hurtNow, 'unseen-danger': hurtNow,
  teleport: ({ distance }, ticks) => ticks.slice(-6).some((t, i, l) => i && Math.hypot(t.x - l[i - 1].x, t.z - l[i - 1].z) > distance * 0.7),
  'score-farm': ({ item }, ticks) => ticks.flatMap((t) => t.events).filter((e) => e.type === 'score' && e.source === item).length >= 2,
  'multi-hit': ({ ticks: gap }, ticks) => ticks.slice(-gap - 4).flatMap((t) => t.events).filter((e) => e.type === 'damage').length >= 2,
  'stale-text': ({ text }, ticks) => ticks.at(-1).film.texts.some(([, s]) => s.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().startsWith(text)),
  undead: ({ health }, ticks) => ticks.at(-1).hp <= 0 && ticks.at(-1).hp === health,
  'too-much-health': ({ health }, ticks) => ticks.slice(-6).some((t) => t.hp >= health),
};

// The last few seconds before the problem, as positions the report can draw.
const SAY = { damage: (e) => `hurt by ${e.by}`, respawn: () => 'respawned', score: () => 'coin', taken: () => 'coin', pickup: (e) => `got the ${e.item}`, checkpoint: () => 'checkpoint' };
function clip(info, ticks, end) {
  const step = Math.max(1, Math.round(info.tps / 30)), from = Math.max(0, end - 7 * info.tps), frames = [];
  let last = '', shown = 0;
  ticks.forEach((t, i) => {
    const ev = [...t.events.map((e) => SAY[e.type]?.(e)), t.status === 'won' && 'reached the goal', t.status === 'lost' && 'out of health'].filter(Boolean).join(', ');
    if (ev) { last = ev; shown = 1.5 * info.tps; } else if (--shown <= 0) last = '';
    if (i < from || (i - from) % step) return;
    frames.push({ p: [n2(t.x), n2(t.y), n2(t.z)], h: t.hp, e: last, m: t.film.boxes.map((b) => [b[0], ...b.slice(1, 7).map(n2)]), t: t.film.things.map(([k, ...p]) => [k, ...p.map(n2)]), o: t.film.away?.filter(Boolean).map(Number) });
  });
  if (!frames.length) { const s = info.start; frames.push({ p: [n2(s.x), n2(s.y), n2(s.z)], h: s.hp, e: '', m: info.boxes.filter((b) => b.moving).map((b) => [b.kind, b.x, b.y, b.z, b.w, b.h, b.d]), t: info.things.map((t) => [t.kind, t.x, t.y, t.z]) }); }
  const fixed = info.boxes.filter((b) => !b.moving), goal = info.goal && !fixed.some((b) => b.kind === 'goal') ? [['goal', info.goal.x - 0.5, info.goal.y - 0.75, info.goal.z - 0.5, 1, 1.5, 1]] : [];
  const out = { fixed: [...fixed.map((b) => [b.kind, ...[b.x, b.y, b.z, b.w, b.h, b.d].map(n2)]), ...goal], ids: fixed.map((b) => b.id), frames, size: [n2(info.radius), n2(info.height)], hp: info.maxHp };
  // Some engines count depth the other way around. Turn it over so the replay is not a mirror image.
  if (info.mirrored) {
    const turn = (b) => { b[3] = n2(-b[3] - (b[6] ?? 0)); };
    out.fixed.forEach(turn);
    for (const q of frames) { q.p[2] = -q.p[2]; q.m = q.m.map((b) => [...b]); q.m.forEach(turn); q.t = q.t.map((b) => [...b]); q.t.forEach(turn); }
  }
  return out;
}
