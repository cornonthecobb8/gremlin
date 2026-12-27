// Checks for games played as whole runs: random floors, shops and gear that stacks.
const pct = (x) => `${Math.round(x * 100)}%`;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const won = (r) => r.outcome === 'won';
const TESTERS = ['casual', 'reckless']; // Careful wins too often to show a difference

export const RUN_LIMITS = {
  spike: 0.2,       // a floor this much deadlier than both neighbours
  cannotAfford: 0.02,
  strongItem: 0.25, // extra win rate over a typical item
  combo: 0.2,       // extra win rate beyond what the two items give separately
  sealedItems: 3,
  quickExitSeconds: 3, // floors with the exit this close to the start are over at once
  quickExits: 0.1,
  mending: 0.8,        // enemies that win back this much of the damage dealt
  stalled: 0.02,
};

const jobsFor = (kits, from, n, order = 0) => kits.flatMap(({ kit, kitDud }) => TESTERS.flatMap((bot) =>
  Array.from({ length: n }, (_, i) => ({ level: 'run', bot, index: from + i, kit, kitDud })))).map((j, i) => ({ ...j, level: j.level, order: order + i }));
const key = (kit) => [...kit].sort().join('+');

// Start runs with each item (real and dud), then with each pair. Pairs that look
// too strong are played again on fresh seeds, because with this many pairs a few
// will look strong by luck.
export async function testKits(game, play, runs, repeats = []) {
  if (!game.giveGear || !game.gear?.length) return null;
  const single = Math.max(30, Math.round(runs * 0.4)), pair = Math.max(20, Math.round(runs * 0.15)), again = Math.max(60, Math.round(runs * 0.75));
  const level = game.levels[0], on = (jobs) => jobs.map((j) => ({ ...j, level }));
  const singles = game.gear.flatMap((g) => [{ kit: [g] }, { kit: [g], kitDud: true }]);
  const pairs = game.gear.flatMap((a, i) => game.gear.slice(i + 1).map((b) => ({ kit: [a, b] })));
  const first = await play(on([...jobsFor(singles, 10000, single), ...jobsFor(pairs, 10000, pair, 1e6)]));

  const real = new Map(), dud = new Map();
  for (const r of first) { const m = r.kitDud ? dud : real, k = key(r.kit); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  const base = mean([...dud.values()].flat().map(won));
  const items = game.gear.map((g) => {
    const a = real.get(g), b = dud.get(g), diff = a.map((r, i) => won(r) - won(b[i])), m = mean(diff);
    const err = 1.96 * Math.sqrt(mean(diff.map((d) => (d - m) ** 2)) / diff.length);
    const same = a.filter((r, i) => r.outcome === b[i].outcome && r.ticks === b[i].ticks && r.hp === b[i].hp).length;
    return { item: g, runs: a.length, win: mean(a.map(won)), dudWin: mean(b.map(won)), gain: m, err, same, round: a.find(won) ?? a[0] };
  });
  const gain = Object.fromEntries(items.map((x) => [x.item, x.gain]));
  // A pair cannot win more than every run, so the expected value is capped too.
  const expected = ([a, b]) => Math.min(1, base + Math.max(0, gain[a]) + Math.max(0, gain[b]));
  // Gear that was offered to players who already had it: does a second copy do anything?
  const doubles = [];
  for (const g of repeats) {
    const rs = await play(on(jobsFor([{ kit: [g] }, { kit: [g, g] }], 80000, 30)));
    const one = rs.filter((r) => r.kit.length === 1), two = rs.filter((r) => r.kit.length === 2);
    doubles.push({ item: g, runs: one.length, same: one.filter((r, i) => r.outcome === two[i].outcome && r.ticks === two[i].ticks && r.hp === two[i].hp).length });
  }
  const suspects = pairs.map(({ kit }) => ({ kit, extra: mean(real.get(key(kit)).map(won)) - expected(kit) }))
    .filter((x) => x.extra >= RUN_LIMITS.combo * 0.75).sort((a, b) => b.extra - a.extra).slice(0, 5);
  const combos = [];
  if (suspects.length) {
    const parts = [...new Set(suspects.flatMap((s) => s.kit))].map((g) => ({ kit: [g] }));
    const second = await play(on(jobsFor([...suspects.map(({ kit }) => ({ kit })), ...parts, { kit: [] }], 50000, again)));
    const rate = (kit) => mean(second.filter((r) => key(r.kit) === key(kit)).map(won)), none = rate([]);
    for (const { kit } of suspects) {
      const win = rate(kit), [a, b] = kit.map((g) => rate([g])), want = Math.min(1, none + Math.max(0, a - none) + Math.max(0, b - none));
      const n = again * TESTERS.length, err = 1.96 * Math.sqrt((0.25 * 4) / n);
      combos.push({ kit, runs: n, win, alone: [a, b], none, extra: win - want, sure: win - want > err, round: second.find((r) => key(r.kit) === key(kit) && won(r)) });
    }
    return { base, items, combos, doubles, rounds: first.length + second.length };
  }
  return { base, items, combos, doubles, rounds: first.length };
}

// Gear that every one of these players had, which hints at the cause.
function shared(rs) {
  const all = (rs[0].badPrice.gear ?? []).filter((g) => rs.every((r) => r.badPrice.gear.includes(g)));
  return rs.length >= 5 && all.length ? `, always while holding the ${all.join(' and ')}` : '';
}

export function runFindings(game, records, kits, add, at) {
  const level = game.levels[0], tries = records.filter((r) => r.bot !== 'gremlin');

  const items = records.flatMap((r) => r.sealedItems.map((x) => ({ ...x, r })));
  if (items.length >= RUN_LIMITS.sealedItems) {
    const x = items[0], kinds = [...new Set(items.map((i) => i.kind))];
    add({ type: 'sealed-item', severity: 'medium', level, title: 'Some items are generated where nobody can reach them',
      detail: `${items.length} items (${kinds.slice(0, 5).join(', ')}) were walled in on floors with no locked doors. The first was a ${x.kind} on floor ${x.floor}, at column ${x.x}, row ${x.y}.`,
      evidence: { items: items.length }, replay: at(x.r, x.t) });
  }

  const lost = records.flatMap((r) => r.lostKeys.map((k) => ({ ...k, r })));
  if (lost.length) add({ type: 'lost-key', severity: 'high', level, title: 'Keys can be locked behind their own door',
    detail: `On ${lost.length} generated floors the only key could not be reached without already having a key. The first was on floor ${lost[0].floor}, at column ${lost[0].x}, row ${lost[0].y}.`, evidence: { floors: lost.length }, replay: at(lost[0].r, lost[0].t) });

  const exits = records.flatMap((r) => r.exits.map((d) => ({ d, r }))), step = 2 / game.ticksPerSecond;
  const quick = exits.filter((x) => x.d * step < RUN_LIMITS.quickExitSeconds);
  if (exits.length >= 100 && quick.length / exits.length >= RUN_LIMITS.quickExits) {
    const sorted = exits.map((x) => x.d).sort((a, b) => a - b);
    add({ type: 'quick-exit', severity: 'medium', level, title: 'The exit is often right next to the start',
      detail: `On ${pct(quick.length / exits.length)} of floors you can walk straight out in under ${RUN_LIMITS.quickExitSeconds} seconds. The exit is anywhere from ${sorted[0]} to ${sorted.at(-1)} steps away, usually about ${sorted[sorted.length >> 1]}.`, evidence: { share: quick.length / exits.length, shortest: sorted[0], median: sorted[sorted.length >> 1] }, replay: at(quick[0].r, 0) });
  }

  // Ordinary enemies that heal nearly as fast as they are hurt, in rounds where any healing happened.
  for (const kind of new Set(tries.flatMap((r) => Object.keys(r.enemyHealed)))) {
    const rs = tries.filter((r) => r.enemyHealed[kind]), sum = (k) => rs.reduce((s, r) => s + (r[k][kind] ?? 0), 0), hurt = sum('enemyHurt'), healed = sum('enemyHealed');
    if (rs.length < 10 || healed / Math.max(1, hurt) < RUN_LIMITS.mending) continue;
    const r = rs.reduce((a, b) => (b.enemyHealed[kind] > a.enemyHealed[kind] ? b : a));
    add({ type: 'outhealed', severity: 'medium', level, title: `The ${kind} heals nearly as fast as you can hurt it`,
      detail: `In the ${rs.length} runs where a ${kind} was healed, it got back ${pct(healed / hurt)} of the damage it took. In the worst run it recovered ${r.enemyHealed[kind]} health.`, evidence: { runs: rs.length, share: healed / hurt }, replay: at(r, 0) });
  }

  // How deadly each floor is, for those who get there. The last floor is meant to be hard.
  const deadly = [];
  for (let f = 1; f <= game.floors; f++) {
    const there = tries.filter((r) => r.floor >= f);
    deadly[f] = { n: there.length, died: there.length ? there.filter((r) => r.floor === f && r.outcome === 'lost').length / there.length : 0 };
  }
  for (let f = 1; f < game.floors; f++) {
    const near = [deadly[f - 1], deadly[f + 1]].filter((x) => x && x.n >= 30).slice(0, 2), here = deadly[f];
    if (here.n < 30 || !near.length) continue;
    const prev = f > 1 ? deadly[f - 1].died : 0, next = f + 1 < game.floors && deadly[f + 1].n >= 30 ? deadly[f + 1].died : 0;
    if (here.died - Math.max(prev, next) >= RUN_LIMITS.spike) add({ type: 'difficulty-spike', severity: 'medium', level, title: `Floor ${f} is a sudden difficulty spike`,
      detail: `${pct(here.died)} of players who reach floor ${f} die there, against ${f > 1 ? `${pct(prev)} on floor ${f - 1}` : 'none before it'}${f + 1 < game.floors ? ` and ${pct(next)} on floor ${f + 1}` : ''}.`,
      evidence: { deaths: deadly.slice(1).map((x) => x.died) }, replay: (() => { const r = tries.find((x) => x.floor === f && x.outcome === 'lost'); return at(r, Math.max(0, r.ticks - 60)); })() });
  }

  const shop = {};
  for (const r of tries) for (const [k, v] of Object.entries(r.shop)) { const s = shop[k] ??= { seen: 0, afford: 0, price: v.price, r }; s.seen++; s.afford += v.afford; }
  for (const [kind, s] of Object.entries(shop)) if (s.seen >= 50 && s.afford / s.seen < RUN_LIMITS.cannotAfford) add({ type: 'cannot-afford', severity: 'medium', level, title: `Nobody can afford the ${kind}`,
    detail: `It costs ${s.price} gold. ${s.afford} of ${s.seen} runs that saw one ever had enough.`, evidence: s.seen && { seen: s.seen, afford: s.afford, price: s.price }, replay: at(s.r, 0) });
  const wrong = records.filter((r) => r.badPrices);
  for (const item of new Set(wrong.map((r) => r.badPrice.item))) {
    const rs = wrong.filter((r) => r.badPrice.item === item), b = rs[0].badPrice;
    add({ type: 'wrong-price', severity: 'high', level, title: `Buying the ${item} charges the wrong price`,
      detail: `It is listed at ${b.price} gold, but the player paid ${b.paid}. Seen in ${rs.length} runs${shared(rs)}.`, evidence: { rounds: rs.length, price: b.price, paid: b.paid }, replay: at(rs[0], b.t) });
  }

  const stalled = tries.filter((r) => r.outcome === 'timeout' && !r.blocked && !r.trap);
  if (stalled.length / tries.length >= RUN_LIMITS.stalled) add({ type: 'stalled', severity: 'medium', level, title: 'Some runs stop making progress',
    detail: `In ${stalled.length} of ${tries.length} runs the player stayed alive but never got off a floor. Gremlin could not tell why, so check the replay.`, evidence: { rounds: stalled.length }, replay: at(stalled[0], Math.max(0, stalled[0].ticks - 100)) });

  if (!kits) return;
  const from = (r) => ({ run: r.id, tick: 0, kit: r.kit });
  for (const x of kits.items) {
    const others = kits.items.filter((y) => y !== x).map((y) => y.gain).sort((a, b) => a - b), typical = others[others.length >> 1];
    if (x.same / x.runs >= 0.98) add({ type: 'useless-item', severity: 'medium', level, title: `The ${x.item} does nothing`,
      detail: `Gremlin played ${x.runs} runs twice, starting with a working ${x.item} and then with a dud. ${x.same === x.runs ? 'All' : x.same} ended exactly the same way.`, evidence: { ...x, round: undefined }, replay: from(x.round) });
    else if (x.gain + x.err < 0 && x.gain <= -0.08) add({ type: 'harmful-item', severity: 'medium', level, title: `The ${x.item} makes you worse off`,
      detail: `Runs that start with it win ${pct(x.win)}. The same runs with a dud win ${pct(x.dudWin)}.`, evidence: { ...x, round: undefined }, replay: from(x.round) });
    else if (x.gain - typical - x.err > 0 && x.gain - typical >= RUN_LIMITS.strongItem) add({ type: 'one-best-choice', severity: 'medium', level, title: `The ${x.item} is far stronger than the other choices`,
      detail: `Starting with it raises the win rate from ${pct(x.dudWin)} to ${pct(x.win)}. A typical one adds ${Math.round(typical * 100)} points.`, evidence: { ...x, round: undefined }, replay: from(x.round) });
  }
  const dull = kits.doubles.filter((d) => d.same / d.runs >= 0.98), offered = (g) => tries.reduce((s, r) => s + (r.repeats[g] ?? 0), 0);
  if (dull.length) { const r = tries.find((x) => x.repeats[dull[0].item]); add({ type: 'repeat-offer', severity: 'medium', level, title: 'You are offered gear you already have',
    detail: `Owned gear came up again ${dull.reduce((s, d) => s + offered(d.item), 0)} times, and a second copy does nothing for: ${dull.map((d) => d.item).join(', ')}.`, evidence: { items: dull.map((d) => d.item) }, replay: at(r, 0) }); }
  for (const c of kits.combos) if (c.sure && c.extra >= RUN_LIMITS.combo) add({ type: 'broken-combo', severity: 'medium', level, title: `The ${c.kit[0]} and ${c.kit[1]} are overpowered together`,
    detail: `Win rate with both: ${pct(c.win)}. With only the ${c.kit[0]}: ${pct(c.alone[0])}. With only the ${c.kit[1]}: ${pct(c.alone[1])}. With neither: ${pct(c.none)}. Confirmed on ${c.runs} fresh runs.`, evidence: { ...c, round: undefined }, replay: from(c.round) });
}

export function floorTable(game, records) {
  const out = {};
  for (const bot of new Set(records.map((r) => r.bot))) {
    const rs = records.filter((r) => r.bot === bot);
    out[bot] = Array.from({ length: game.floors }, (_, i) => rs.filter((r) => r.floor >= i + 1).length / rs.length);
  }
  return out;
}
