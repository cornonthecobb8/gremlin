import { makeDungeon } from './engine.js';
import { rules as r, levels as l } from './dungeon.js';

const edit = (level, changes) => ({ ...level, map: level.map.map((row, y) => changes[y] ?? row) });

export const rules = {
  ...r,
  ogre: { ...r.ogre, windup: 9 },
  weapons: { ...r.weapons, hammer: { damage: 4, cooldown: 10, range: 1 } },
  shieldBlocks: 1, plateOnce: true, emptyChestCheck: true,
};

export const levels = {
  ...l,
  2: edit(l[2], { 4: '#.......#........#' }),
  3: edit(l[3], { 1: '#@..k.#........#' }),
  4: edit(l[4], { 5: '#...+..........###', 6: '#..............G>#' }),
  5: edit(l[5], { 4: '#vvv#.##.......#', 5: '#......#.......#', 3: '#..........$...#' }),
  7: { name: 'Long Hall', map: [
    '############',
    '#@....$....#',
    '##########.#',
    '#....s.....#',
    '#.##########',
    '#....$....>#',
    '############'] },
};

export default makeDungeon({ name: 'dungeon-fixed', rules, levels });
