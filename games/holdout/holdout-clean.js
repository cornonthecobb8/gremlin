import { makeGame } from './engine.js';
import { rules as r, levels as l } from './holdout.js';

const edit = (level, rows) => ({ ...level, map: level.map.map((row, y) => rows[y] ?? row) });

export const rules = {
  ...r,
  pace: { normal: 2, boots: 1 },
  tonic: { heals: 3, upTo: 6 },
  stops: '#DGL',
  weapons: { ...r.weapons, axe: { damage: 3, cooldown: 9, range: 1 } },
  foes: { ...r.foes, warden: { ...r.foes.warden, mendEvery: 40 } },
  nest: { ...r.nest, brood: 3 },
};

export const levels = {
  ...l,
  1: edit(l[1], { 3: '#..$.......##.##' }),
  2: edit(l[2], { 1: '#@...T.#.........#' }),
  3: edit(l[3], { 6: '#..k...D.........#' }),
  5: { ...l[5], hold: 60 },
};

export default makeGame({ name: 'holdout-clean', rules, levels });
