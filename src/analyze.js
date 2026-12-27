// Turns a pile of round records into a ranked list of problems.
// Every finding carries its numbers and a round you can replay.
import { runFindings } from './runs.js';

const pct = (x) => `${Math.round(x * 100)}%`;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const rate = (rs, f) => (rs.length ? rs.filter(f).length / rs.length : 0);
const won = (r) => r.outcome === 'won';
const group = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
// Half-width of a 95% interval for the difference between two win rates.
const margin = (a, na, b, nb) => 1.96 * Math.sqrt((a * (1 - a) + 0.25 / na) / na + (b * (1 - b) + 0.25 / nb) / nb);
const spread = (xs) => { const m = mean(xs); return xs.length > 1 ? xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length : 0; };

export const LIMITS = {
  reactionSeconds: 0.25, // attacks with less warning than this cannot be dodged by people
  quietSeconds: 8,       // longest stretch with nothing to do
  bossSkipped: 0.25,     // share of wins that never beat the boss
  choiceGap: 0.2,        // win rate lead that makes one option the only real choice
  payoutRepeats: 5,      // same spot paying out this often is a farm
};

// Which gear can be tested where.
export function gearJobs(game, levels, runs) {
  if (!game.dropGear) return [];
  const jobs = [];
  for (const level of levels) {
    const things = game.observe(game.create({ level, seed: 1 })).things;
    const gear = things.filter((t) => t.use === 'gear');
    for (const item of new Set(gear.map((t) => t.kind))) for (const bot of ['careful', 'reckless']) for (let index = 0; index < runs; index++) {
      for (const dud of [false, true]) jobs.push({ level, bot, index, gear: item, dud, order: jobs.length });
    }
  }
  return jobs;
}

// An enemy that recovers most of what it loses and is never beaten.
function outhealed(rs) {
  for (const kind of new Set(rs.flatMap((r) => Object.keys(r.enemyHealed)))) {
    const sum = (k) => rs.reduce((s, r) => s + (r[k][kind] ?? 0), 0), hurt = sum('enemyHurt'), healed = sum('enemyHealed');
    if (hurt >= 20 && healed / hurt >= 0.5 && !rs.some((r) => r.kills[kind])) {
      const r = rs.reduce((a, b) => ((b.enemyHurt[kind] ?? 0) > (a.enemyHurt[kind] ?? 0) ? b : a));
      return { kind, r, tick: 0, why: `The ${kind} heals back ${pct(healed / hurt)} of the damage the player deals, and no bot ever beat it.` };
    }
  }
  return null;
}

// Explain why nobody could finish a level.
function whyImpossible(rs, goalBots, blocked, secs) {
  const alive = goalBots.filter((r) => r.outcome === 'timeout'), healer = outhealed(goalBots);
  if (healer) return healer;
  const opened = goalBots.filter((r) => r.exitOpen);
  if (opened.length) {
    const r = opened.reduce((a, b) => (b.exitOpen.ticks > a.exitOpen.ticks ? b : a));
    return { r, tick: r.exitOpen.t, why: `A way to the exit did open, but for ${secs(r.exitOpen.ticks)} at most, when the exit was ${r.exitOpen.steps} steps away.` };
  }
  if (blocked.length) return { r: blocked[0], tick: 0, why: `In ${blocked.length} rounds no path led to the exit, with no key, untried object or enemy left that could open one. Only ${blocked[0].blocked.cells} tiles can be reached.` };
  return { r: alive[0] ?? rs[0], tick: 0, why: 'The bots could not work out why, so check this one by hand.' };
}

// Each round is played twice with the same seed: once with the item working and
// once with a dud. Until the pickup both are identical, so any difference
// afterwards comes from the item. Returns helps, hurts, useless or unclear.
export function gearTests(records) {
  const out = [];
  const hurt = (r) => r.damage.reduce((s, h) => s + h.amount, 0);
  const clear = (xs) => (Math.abs(mean(xs)) > 1.96 * Math.sqrt(spread(xs)) ? Math.sign(mean(xs)) : 0);
  for (const [, rs] of group(records, (r) => `${r.level}/${r.gear0}`)) {
    const pairs = [...group(rs, (r) => r.id).values()].map((x) => [x.find((r) => !r.dud), x.find((r) => r.dud)]).filter(([a]) => a.gotGear);
    if (pairs.length < 20) continue;
    const real = pairs.map((p) => p[0]), dud = pairs.map((p) => p[1]);
    const same = (k) => pairs.filter(([a, b]) => a.outcome === k && b.outcome === k);
    // Above zero means the item was better. Finishing sooner is good, and so is surviving longer.
    const signs = [
      clear(pairs.map(([a, b]) => won(a) - won(b))),
      clear(pairs.map(([a, b]) => hurt(b) - hurt(a))),
      clear(same('won').map(([a, b]) => b.ticks - a.ticks)),
      clear(same('lost').map(([a, b]) => a.ticks - b.ticks)),
    ];
    const identical = pairs.filter(([a, b]) => a.outcome === b.outcome && a.ticks === b.ticks && a.hp === b.hp).length;
    const slower = mean(same('won').map(([a, b]) => a.ticks - b.ticks)) / (mean(same('won').map(([, b]) => b.ticks)) || 1);
    // The item only had a chance to matter if there was danger after it was picked up.
    const tested = pairs.filter(([a, b]) => b.damage.some((d) => d.t > a.gotGear)).length;
    let verdict = 'unclear';
    if (signs.includes(1)) verdict = signs.includes(-1) ? 'mixed' : 'helps';
    else if (identical / pairs.length >= 0.98 && tested >= 20) verdict = 'useless';
    // Small costs are normal trade-offs. Only report a clear and sizeable loss.
    else if ((signs[0] < 0 && rate(dud, won) - rate(real, won) >= 0.05)
      || (signs[1] < 0 && mean(real.map(hurt)) >= 1.25 * mean(dud.map(hurt)))
      || (signs[2] < 0 && slower >= 0.1)) verdict = 'hurts';
    const side = (x) => ({ win: rate(x, won), damage: mean(x.map(hurt)), seconds: mean(x.map((r) => r.ticks)) });
    out.push({ item: rs[0].gear0, level: rs[0].level, verdict, pairs: pairs.length, identical, real: side(real), dud: side(dud) });
  }
  return out;
}

// `gearRounds` are the paired rounds from gearJobs.
export function analyze(game, records, gearRounds = [], kits = null) {
  const found = [];
  const sec = (t) => t / game.ticksPerSecond;
  const secs = (t) => `${sec(t).toFixed(1)}s`;
  const add = (f) => found.push(f);
  const names = game.levelNames ?? {};
  const L = (l) => (names[l] ? `Level ${l} (${names[l]})` : `Level ${l}`);
  const at = (r, t) => ({ run: r.id, tick: t });

  // Crashes, grouped by message.
  for (const [message, rs] of group(records.filter((r) => r.crash), (r) => r.crash.message)) {
    const levels = [...new Set(rs.map((r) => r.level))], r = rs.reduce((a, b) => (b.ticks < a.ticks ? b : a));
    add({ type: 'crash', severity: 'high', level: levels.join(', '), title: 'The game crashes',
      detail: `The game threw an error in ${rs.length} rounds on ${levels.map(L).join(', ')}, right after the "${r.crash.action}" action: ${message}. Source: ${r.crash.at}.`,
      evidence: { rounds: rs.length, message, at: r.crash.at }, replay: at(r, r.ticks) });
  }

  for (const [level, rs] of group(records, (r) => r.level)) {
    const goalBots = rs.filter((r) => r.bot !== 'gremlin'), wins = rs.filter(won);

    const blocked = rs.filter((r) => r.blocked), alive = goalBots.filter((r) => r.outcome === 'timeout');
    const impossible = !wins.length && rs.length >= 20 && alive.length >= goalBots.length / 4;
    if (impossible) {
      const { why, r, tick } = whyImpossible(rs, goalBots, blocked, secs);
      add({ type: 'impossible', severity: 'high', level, title: `${L(level)} cannot be finished`,
        detail: `Nobody won in ${rs.length} rounds, even when the player survived until time ran out. ${why}`,
        evidence: { rounds: rs.length, wins: 0, sealedRounds: blocked.length }, replay: at(r, tick) });
    } else if (goalBots.length >= 20) {
      const best = Math.max(...[...group(goalBots, (r) => r.bot).values()].map((x) => rate(x, won)));
      const healer = best < 0.05 && outhealed(goalBots);
      if (healer) add({ type: 'outhealed', severity: 'high', level, title: `The ${healer.kind} on ${L(level)} heals too fast to beat`,
        detail: `${healer.why} The best bot won ${pct(best)} of its rounds.`, evidence: { bestWinRate: best }, replay: at(healer.r, 0) });
      else if (best < 0.05) add({ type: 'too-hard', severity: 'medium', level, title: `${L(level)} is almost unwinnable for the bots`,
        detail: `The best bot won ${pct(best)} of its rounds. People may do better, so check this one by hand.`,
        evidence: { bestWinRate: best }, replay: at(goalBots.find((r) => r.outcome === 'lost') ?? goalBots[0], 0) });
    }

    // Others can win this level, but these rounds used up something they needed.
    const sealed = blocked.filter((r) => r.blocked.never);
    if (game.floors && wins.length && sealed.length) {
      const r = sealed[0], entered = rs.reduce((s, x) => s + x.floor, 0);
      add({ type: 'bad-floor', severity: 'high', level, title: 'Some random floors cannot be finished',
        detail: `${sealed.length} of about ${entered} generated floors had no way to the exit and no reachable key (first seen on floor ${r.blocked.floor}).`,
        evidence: { floors: sealed.length, entered }, replay: at(r, r.blocked.t) });
    }
    const locked = game.floors ? blocked.filter((r) => !r.blocked.never) : blocked;
    if (wins.length && locked.length) {
      const blocked = locked, r = blocked[0], byGoal = blocked.filter((x) => x.bot !== 'gremlin').length;
      add({ type: 'lockout', severity: 'high', level, title: `You can lock yourself out of finishing ${L(level)}`,
        detail: `The level can be won, but in ${blocked.length} of ${rs.length} rounds the player used up the only way to reach the exit, such as spending a key on another door. ${byGoal} of those were bots trying to win.`,
        evidence: { rounds: blocked.length, triedToWin: byGoal }, replay: at(r, r.blocked.t) });
    }

    // Items that no round ever had a path to.
    if (!impossible && !game.floors) for (const item of rs[0].unreached.filter((k) => rs.every((r) => r.unreached.includes(k)))) {
      const [kind, pos] = item.split('@'), [x, y] = pos.split(',');
      add({ type: 'unreachable-item', severity: 'medium', level, title: `The ${kind} on ${L(level)} can never be reached`,
        detail: `No path to the ${kind} at column ${x}, row ${y} ever opened in ${rs.length} rounds.`, evidence: { at: { x: +x, y: +y }, rounds: rs.length }, replay: at(rs[0], 0) });
    }

    const out = rs.filter((r) => r.outside);
    if (out.length) {
      const spots = [...group(out, (r) => `${r.outside.x},${r.outside.y}`)].sort((a, b) => b[1].length - a[1].length);
      const r = spots[0][1][0];
      add({ type: 'out-of-bounds', severity: 'high', level, title: `You can leave the map on ${L(level)}`,
        detail: `The player got outside the level in ${out.length} rounds, most often at column ${r.outside.x}, row ${r.outside.y}. There is probably a gap in the wall there.`,
        evidence: { rounds: out.length, at: r.outside }, replay: at(r, r.outside.t) });
    }

    const trapped = rs.filter((r) => r.trap);
    if (trapped.length) {
      const spots = [...group(trapped, (r) => r.trap.cells)].sort((a, b) => b[1].length - a[1].length);
      const r = spots[0][1][0], byGoal = trapped.filter((x) => x.bot !== 'gremlin').length;
      add({ type: 'trap', severity: 'high', level, title: `You can get stuck forever on ${L(level)}`,
        detail: `In ${trapped.length} of ${rs.length} rounds the player entered an area with no way out (${r.trap.cells} tiles, entered at column ${r.trap.x}, row ${r.trap.y}). ${byGoal} of those were bots trying to win.`,
        evidence: { rounds: trapped.length, triedToWin: byGoal, at: { x: r.trap.x, y: r.trap.y } }, replay: at(r, r.trap.t) });
    }

    const bossWins = wins.filter((r) => r.bossesAtEnd > 0 && !r.outside);
    if (bossWins.length && bossWins.length / wins.length >= LIMITS.bossSkipped) {
      const r = bossWins[0], byBot = group(goalBots, (x) => x.bot);
      const note = [...byBot].map(([b, x]) => `${b} won ${pct(rate(x, won))}`).join(', ');
      add({ type: 'boss-skipped', severity: 'medium', level, title: `The boss on ${L(level)} can be ignored`,
        detail: `${bossWins.length} of ${wins.length} wins left the boss alive. ${note[0].toUpperCase() + note.slice(1)}.`,
        evidence: { wins: wins.length, bossAlive: bossWins.length }, replay: at(r, Math.max(0, r.ticks - 40)) });
    }

    // Quiet stretches, measured on the fastest way through.
    const byBot = [...group(goalBots.filter(won), (r) => r.bot).values()].filter((x) => x.length >= 10);
    if (byBot.length) {
      const fastest = byBot.reduce((a, b) => (median(b.map((r) => r.ticks)) < median(a.map((r) => r.ticks)) ? b : a));
      const q = median(fastest.map((r) => r.quiet));
      if (sec(q) >= LIMITS.quietSeconds) add({ type: 'dead-time', severity: 'low', level, title: `Nothing happens for ${secs(q)} on ${L(level)}`,
        detail: `Even the fastest bot spends ${secs(q)} in a row with no enemies near and nothing to pick up, out of a ${secs(median(fastest.map((r) => r.ticks)))} round.`,
        evidence: { quietSeconds: sec(q) }, replay: at(fastest[0], 0) });
    }

    // Items: compare rounds that chose to take it with rounds that chose not to.
    const keys = [...new Set(goalBots.flatMap((r) => Object.keys(r.policy)))];
    if (!game.floors) for (const k of keys) {
      const arms = group(goalBots.filter((r) => r.policy[k] !== undefined), (r) => r.policy[k]);
      if (!arms.has('take') && !arms.has('skip') && arms.size > 1) {
        const rows = [...arms].map(([name, x]) => ({ name, n: x.length, win: rate(x, won), x })).sort((a, b) => b.win - a.win);
        const [a, b] = rows;
        if (a.win - b.win >= LIMITS.choiceGap && a.win - b.win > margin(a.win, a.n, b.win, b.n)) add({
          type: 'one-best-choice', severity: 'medium', level, title: `The ${a.name} is the only real ${k} choice on ${L(level)}`,
          detail: `Win rates: ${rows.map((r) => `${r.name} ${pct(r.win)}`).join(', ')}. Each bot was told which one to take at random, so this is a fair comparison.`,
          evidence: { winRates: Object.fromEntries(rows.map((r) => [r.name, r.win])) }, replay: at(a.x.find(won), 0) });
      }
    }
  }

  // The rest is grouped across levels, so one cause gives one finding.
  const where = (rs) => [...new Set(rs.map((r) => r.level))].sort();
  const over = records.filter((r) => r.overHp);
  if (over.length) {
    const top = over.reduce((a, b) => (b.overHp.hp > a.overHp.hp ? b : a));
    add({ type: 'over-max-health', severity: 'medium', level: where(over).join(', '), title: 'Health goes above its maximum',
      detail: `Seen in ${over.length} rounds on level ${where(over).join(', ')}, up to ${top.overHp.hp} health.`, evidence: { rounds: over.length, most: top.overHp.hp }, replay: at(top, top.overHp.t) });
  }

  // A source is endless if it keeps paying well past the number of them on the level.
  const farms = records.flatMap((r) => Object.entries(r.payouts).filter(([k, v]) => v.n - v.placed >= LIMITS.payoutRepeats).map(([k, v]) => ({ r, k, v })));
  for (const [source, xs] of group(farms, (x) => x.k)) {
    const top = xs.reduce((a, b) => (b.v.total > a.v.total ? b : a)), lv = where(xs.map((x) => x.r));
    const normal = median(records.filter((r) => r.level === top.r.level && r.bot !== 'gremlin' && won(r)).map((r) => r.score));
    const [x, y] = top.v.spots[0].split(',');
    add({ type: 'score-farm', severity: 'medium', level: lv.join(', '), title: `Endless points from the ${source} on ${L(top.r.level)}`,
      detail: `Points from "${source}" were paid out ${top.v.n} times in a single round, for ${top.v.total} points${top.v.spots.length === 1 ? `, always at column ${x}, row ${y}` : ''}. The ${game.floors ? 'floor' : 'level'} starts with ${top.v.placed} of them, and a normal winning round scores about ${normal} in total.`,
      evidence: { rounds: xs.length, mostPayouts: top.v.n, points: top.v.total }, replay: at(top.r, top.v.t) });
  }

  const through = records.flatMap((r) => r.throughWall.map((h) => ({ ...h, r })));
  for (const [by, hs] of group(through, (h) => h.by)) {
    const lv = where(hs.map((h) => h.r));
    add({ type: 'through-walls', severity: 'high', level: lv.join(', '), title: `The ${by} can hit you through walls`,
      detail: `It landed ${hs.length} ${hs.length === 1 ? 'hit' : 'hits'} on level ${lv.join(', ')} with a wall in between and no short way around.`, evidence: { hits: hs.length }, replay: at(hs[0].r, hs[0].t) });
  }

  const walled = records.filter((r) => r.inWall);
  for (const [kind, rs] of group(walled, (r) => r.inWall.kind)) add({ type: 'enemy-in-wall', severity: 'medium', level: where(rs).join(', '), title: `The ${kind} can end up inside a wall`,
    detail: `Seen in ${rs.length} rounds, first at column ${rs[0].inWall.x}, row ${rs[0].inWall.y}.`, evidence: { rounds: rs.length }, replay: at(rs[0], rs[0].inWall.t) });
  for (const [what, rs] of group(records.filter((r) => r.badNumber), (r) => r.badNumber.what)) add({ type: 'bad-number', severity: 'high', level: where(rs).join(', '), title: `The player's ${what} becomes ${rs[0].badNumber.value}`,
    detail: `Seen in ${rs.length} rounds. This value should never be negative or missing.`, evidence: { rounds: rs.length, value: rs[0].badNumber.value }, replay: at(rs[0], rs[0].badNumber.t) });

  const wasted = records.filter((r) => r.badHeal);
  if (wasted.length) {
    const worst = wasted.reduce((a, b) => (b.badHeal.to - b.badHeal.from < a.badHeal.to - a.badHeal.from ? b : a)), h = worst.badHeal;
    add({ type: 'bad-heal', severity: 'high', level: where(wasted).join(', '), title: h.to < h.from ? 'Healing can make you lose health' : 'Healing can do nothing',
      detail: `A healing item was used up at ${h.from} of ${h.max} health and left the player at ${h.to}. Seen in ${wasted.length} rounds.`, evidence: { rounds: wasted.length, ...h }, replay: at(worst, h.t) });
  }

  if (game.floors) runFindings(game, records, kits, add, at);

  // Attacks with too little warning, across all levels.
  const hits = records.flatMap((r) => r.damage.filter((d) => d.warn !== undefined).map((d) => ({ ...d, r })));
  for (const [by, all] of group(hits, (h) => h.by)) {
    // Warnings can shrink on later floors, so judge each floor on its own.
    const hs = [...group(all, (h) => h.floor ?? h.r.level).values()].filter((x) => sec(median(x.map((h) => h.warn))) < LIMITS.reactionSeconds).flat();
    if (!hs.length) continue;
    const warn = median(hs.map((h) => h.warn));
    const deaths = records.filter((r) => r.killedBy === by), levels = [...new Set(hs.map((h) => h.r.level))].sort();
    add({ type: 'no-warning', severity: 'high', level: levels.join(', '), title: `The ${by}'s attack is too fast to react to`,
      detail: `It gives ${sec(warn).toFixed(2)}s of warning${game.floors ? ` on floor ${[...new Set(hs.map((h) => h.floor))].sort().join(', ')}` : ''}. People need about ${LIMITS.reactionSeconds}s just to react. It hit ${hs.length} times and killed the player in ${deaths.length} rounds.`,
      evidence: { warningSeconds: sec(warn), hits: hs.length, deaths: deaths.length }, replay: at(hs[0].r, hs[0].t) });
  }

  // Gear that changes nothing.
  const tests = gearTests(gearRounds);
  for (const [item, ts] of group(tests, (g) => g.item)) {
    if (ts.some((g) => g.verdict === 'helps')) continue; // it works, just not everywhere
    for (const g of ts.filter((x) => x.verdict === 'useless' || x.verdict === 'hurts')) {
      const has = (r) => r.level === g.level && Object.entries(r.policy).some(([k, v]) => v === item || (k === item && v === 'take'));
      const replayed = at(records.find(has) ?? records.find((r) => r.level === g.level), 0), say = (x) => `won ${pct(x.win)}, lost ${x.damage.toFixed(2)} health, took ${sec(x.seconds).toFixed(1)}s`;
      if (g.verdict === 'useless') add({ type: 'useless-item', severity: 'medium', level: g.level, title: `Picking up the ${item} changes nothing on ${L(g.level)}`,
        detail: `Gremlin played ${g.pairs} rounds twice, once with a working ${item} and once with a dud. ${g.identical === g.pairs ? 'All' : g.identical} pairs ended exactly the same way.`, evidence: g, replay: replayed });
      else add({ type: 'harmful-item', severity: 'medium', level: g.level, title: `Picking up the ${item} makes things worse on ${L(g.level)}`,
        detail: `Gremlin played ${g.pairs} rounds twice, once with a working ${item} and once with a dud that left the player as they were. Working: ${say(g.real)}. Dud: ${say(g.dud)}.`, evidence: g, replay: replayed });
    }
  }

  const order = { high: 0, medium: 1, low: 2 };
  found.sort((a, b) => order[a.severity] - order[b.severity]);
  found.forEach((f, i) => { f.id = i + 1; });
  return found;
}

export function summarize(game, records) {
  return [...group(records, (r) => r.level)].map(([level, rs]) => ({
    level, name: game.levelNames?.[level] ?? '',
    bots: Object.fromEntries([...group(rs, (r) => r.bot)].map(([bot, x]) => [bot, {
      rounds: x.length, won: rate(x, won), lost: rate(x, (r) => r.outcome === 'lost'), timeout: rate(x, (r) => r.outcome === 'timeout'), crash: rate(x, (r) => r.outcome === 'crash'),
      medianSeconds: median(x.map((r) => r.ticks)) / game.ticksPerSecond, damage: mean(x.map((r) => r.damage.length)),
    }])),
  }));
}
