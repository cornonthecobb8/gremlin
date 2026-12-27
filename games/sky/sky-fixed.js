import { makePlatformer } from './engine.js';
import { rules as r, levels as l } from './sky.js';

const swap = (level, changes, rest = {}) => ({ ...level, ...rest, boxes: level.boxes.map((b, i) => changes[i + 1] ?? b) });

export const rules = { ...r, safeTicks: 30, evenDiagonals: true, coinsComeBack: false, sweptLanding: true };

export const levels = {
  1: { ...l[1], coins: [l[1].coins[0], [6.5, 2.9, 3.5], l[1].coins[2]] },
  2: swap(l[2], { 4: ['ground', 15.5, 0, -5.8, 3, 1, 3], 5: ['mover', 11, 0, -6.5, 2.5, 1, 2.5, [0, 3, 0, 7]], 6: ['ground', 6, 3, -7, 4, 1, 4], 7: ['goal', 7, 4, -6, 1, 1.5, 1] },
    { checkpoints: [{ box: 3, back: [17, 1, 2] }], coins: [[17, 1.8, 1], [17, 1.8, -4.5]] }),
  3: { ...l[3], boxes: [...l[3].boxes, ['ground', 16.8, -2, 0, 1.2, 1, 2], ['ground', 16.8, -2, 2, 1.2, 2, 2]] },
  4: swap(l[4], { 4: ['wall', 12, 0, -6, 0.5, 9, 8], 6: ['wall', 12, 0, 4, 0.5, 9, 12], 7: ['wall', 12, 3.6, 2, 0.5, 5.4, 2] }),
  5: swap(l[5], { 9: ['ground', 5, 2.7, -10, 3, 1, 3], 10: ['goal', 6, 3.7, -9, 1, 1.5, 1] }),
};

export default makePlatformer({ name: 'sky-fixed', rules, levels });
