// Runs a 3D game written in JavaScript for the explorer. Games in other engines
// have their own driver with the same functions (see remote.js):
//   info                      facts about the level that do not change
//   run(from, actions, opts)  play inputs from a snapshot, return what happened each tick
//   tries(list, to)           play many short attempts, return which ones got to `to` unharmed
import { indexActions, plain } from './actions.js';

export function localDriver(game, level) {
  const copy = game.clone ?? structuredClone, snaps = [];
  const start = game.create({ level, seed: 1 }), first = game.observe(start);
  snaps.push(copy(start));
  const names = game.actions, tps = game.ticksPerSecond;
  const film = (s) => ({ boxes: game.boxes(s).filter((b) => b.moving).map((b) => [b.kind, b.x, b.y, b.z, b.w, b.h, b.d, b.id]), things: game.observe(s).things.map((t) => [t.kind, t.x, t.y, t.z]) });
  const look = (s) => {
    const o = game.observe(s), p = o.player;
    let off = '';
    for (const b of game.boxes(s)) if (!b.solid) off += `${b.id},`;
    return { x: p.x, y: p.y, z: p.z, hp: p.hp, on: p.on, node: `${game.progress?.(s) ?? ''}|${p.on}`, status: game.status(s), off, left: o.things.filter((t) => t.use && t.use !== 'score').map((t) => t.id).join(), events: game.events(s) };
  };
  const info = {
    level, name: game.levelNames?.[level], tps, actions: names, moves: indexActions(names),
    radius: game.bodyRadius, height: game.bodyHeight, bottom: game.bottom(start), goal: first.goal,
    boxes: game.boxes(start), things: first.things, start: look(start), maxHp: first.player.maxHp,
  };

  // opts.rest: after the inputs, wait up to this long for the player to stand still.
  // opts.save: ticks (1 = after the first input) to take a snapshot at. Returns their ids.
  function run(from, actions, { rest = 0, save, film: filming } = {}) {
    const s = copy(snaps[from]), ticks = [], saved = new Map();
    let on = game.observe(s).player.on;
    for (let i = 0; i < actions.length + rest; i++) {
      if (i >= actions.length && on) break;
      const a = i < actions.length ? plain(actions[i]) : 0;
      try { game.step(s, names[a]); } catch (e) {
        return { ticks, saved, crash: { message: e.message, action: names[a], at: (e.stack?.split('\n')[1] ?? '').trim().replace(/\(?file:.*\/(games\/)/, '($1') } };
      }
      const t = look(s);
      t.a = a; on = t.on;
      if (filming) t.film = film(s);
      ticks.push(t);
      if (save?.has(i + 1)) { saved.set(i + 1, snaps.length); snaps.push(copy(s)); }
      if (t.status !== 'playing') break;
    }
    return { ticks, saved };
  }

  function attempt({ from, actions }, to) {
    const s = copy(snaps[from]);
    for (let i = 0; i < actions.length; i++) {
      try { game.step(s, names[plain(actions[i])]); } catch { return false; }
      const status = game.status(s);
      if (status === 'won') return to === 'goal';
      if (status !== 'playing' || game.events(s).some((e) => e.type === 'damage' || e.type === 'respawn')) return false;
      const on = game.observe(s).player.on;
      if (on && `${game.progress?.(s) ?? ''}|${on}` === to) return true;
    }
    return false;
  }

  return { info, run, tries: (list, to) => list.map((x) => attempt(x, to)), close() {} };
}
