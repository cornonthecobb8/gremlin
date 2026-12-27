import { makePlatformer } from './engine.js';

export const rules = {
  speed: 5, jump: 8.2, gravity: 22, bounce: 13, maxFall: 30,
  safeTicks: 0, evenDiagonals: false, coinsComeBack: true, sweptLanding: false,
};

// Boxes: kind, x, y, z, width, height, depth, [move x, y, z, seconds there and back]
export const levels = {
  1: { name: 'First Steps', start: [2, 1, 10], bottom: -6, boxes: [
    ['ground', 0, 0, 8, 4, 1, 4],
    ['ground', 1, 0, 3, 3, 1, 3],
    ['ground', 5, 0.5, 2, 3, 1, 3],
    ['ground', 10, 1, 2, 3, 1, 3],
    ['ground', 10, 1.5, -3, 3, 1, 3],
    ['ground', 5, 1.5, -4, 3, 1, 4],
    ['goal', 6, 2.5, -3.5, 1, 1.5, 1],
  ], coins: [[2.5, 1.8, 4.5], [6.5, 6.4, 3.5], [11.5, 2.8, 3.5]] },

  2: { name: 'Crossing', start: [2, 1, 2], bottom: -6, boxes: [
    ['ground', 0, 0, 0, 4, 1, 4],
    ['mover', 5, 0, 1, 2.5, 1, 2.5, [6, 0, 0, 8]],
    ['ground', 15, 0, 0, 4, 1, 4],
    ['ground', 15.5, 0, -7.5, 3, 1, 3],
    ['mover', 11, 0, -7.5, 2.5, 1, 2.5, [0, 3, 0, 7]],
    ['ground', 6, 3, -8, 4, 1, 4],
    ['goal', 7, 4, -7, 1, 1.5, 1],
  ], checkpoints: [{ box: 3, back: [17, 1, 5] }], coins: [[17, 1.8, 1], [17, 1.8, -6]] },

  3: { name: 'Hot Floor', start: [2, 1, 2], bottom: -8, boxes: [
    ['ground', 0, 0, 0, 5, 1, 4],
    ['lava', 5, 0, 0, 3, 0.6, 4],
    ['ground', 8, 0, 0, 6, 1, 4],
    ['ground', 14, -3, 0, 4, 1, 4],
    ['ground', 18, 0, 0, 5, 1, 4],
    ['wall', 14, -3, -0.5, 4, 4, 0.5],
    ['wall', 14, -3, 4, 4, 4, 0.5],
    ['ground', 18, -3, 0, 5, 3, 4],
    ['ground', 13, -3, 0, 1, 3, 4],
    ['ground', 18.5, 0.5, -5, 4, 1, 3.5],
    ['goal', 20, 1.5, -4.5, 1, 1.5, 1],
  ], coins: [[16, -1.2, 2], [11, 1.8, 2]], foes: [[8.6, 1.5, 1, 4.8, 0, 4], [18.6, 1.5, 3, 3.8, 0, 3]] },

  4: { name: 'Locked Tower', start: [2, 1, 2], bottom: -6, boxes: [
    ['ground', 0, 0, 0, 12, 1, 6],
    ['ground', 3, 0, 6.8, 3, 1, 3],
    ['bounce', 9, 1, 4.5, 1.2, 0.2, 1.2],
    ['wall', 12, 0, 0, 0.5, 4.2, 2],
    ['door', 12, 1, 2, 0.5, 2.6, 2],
    ['wall', 12, 0, 4, 0.5, 4.2, 2],
    ['wall', 12, 3.6, 2, 0.5, 0.6, 2],
    ['ground', 12, 0, 0, 7, 1, 6],
    ['goal', 17, 1, 2.5, 1, 1.5, 1],
  ], key: [4.5, 1.6, 8.6], coins: [[6, 1.8, 1], [14.5, 1.8, 5]] },

  5: { name: 'High Road', start: [2, 1, 2], bottom: -8, boxes: [
    ['ground', 0, 0, 0, 4, 1, 4],
    ['ground', 1, 1, -5, 3, 1, 3],
    ['bounce', 6, 1.8, -4.5, 1.5, 0.2, 1.5],
    ['ground', 9, 4.4, -5.5, 3, 1, 4],
    ['ground', 13.5, 0.9, -5.5, 4, 0.12, 4],
    ['ground', 19, 1, -5, 3, 1, 3],
    ['mover', 19, 1.5, -9.5, 2.5, 0.5, 2.5, [-6, 0, 0, 7]],
    ['ground', 9, 1.6, -10, 3, 1, 3],
    ['ground', 5, 6.4, -10, 3, 1, 3],
    ['goal', 6, 7.4, -9, 1, 1.5, 1],
  ], checkpoints: [{ box: 6, back: [20.5, 2, -3.5] }], coins: [[10.5, 6.2, -3.5], [10.5, 3.4, -8.5]] },
};

export default makePlatformer({ name: 'sky', rules, levels });
