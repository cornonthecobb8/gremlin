import { makeGame } from './engine.js';

export const rules = {
  hp: 6,
  pace: { normal: 2, boots: 2 },
  tonic: { heals: 3, upTo: 99 },
  mailBlocks: 1,
  stops: 'DGL',
  weapons: {
    dagger: { damage: 1, cooldown: 4, range: 1 },
    spear: { damage: 2, cooldown: 7, range: 2 },
    axe: { damage: 1, cooldown: 9, range: 1 },
    crossbow: { damage: 1, cooldown: 5, range: 5 },
  },
  foes: {
    crab: { hp: 3, damage: 2, windup: 6, cooldown: 9, moveEvery: 4, sight: 7, radius: 1 },
    archer: { hp: 2, damage: 2, windup: 10, cooldown: 14, moveEvery: 5, sight: 8, radius: 4 },
    sentry: { hp: 4, damage: 2, windup: 6, cooldown: 10, moveEvery: 3, radius: 1 },
    warden: { hp: 14, damage: 3, windup: 9, cooldown: 14, moveEvery: 4, sight: 9, radius: 2, mendEvery: 4 },
  },
  nest: { every: 30, atOnce: 2, brood: 9999 },
  points: { coin: 5, gem: 15, urn: 5, crab: 5, archer: 10, sentry: 10, warden: 50 },
};

export const levels = {
  1: { name: 'Landing', map: [
    '################',
    '#@....#....#g..#',
    '#.....#....#...#',
    '#..$.......#####',
    '#.....#..c.....#',
    '#..+..#........#',
    '#.....#...$...>#',
    '################'] },
  2: { name: 'Sluice', hold: 100000, map: [
    '##################',
    '#@.....#....T....#',
    '#......#....c....#',
    '#..h...L.........#',
    '#......#....U....#',
    '#.$..+.#........>#',
    '##################'] },
  3: { name: 'Cloister', map: [
    '##################',
    '#@.....#..g...$..#',
    '#......D.........#',
    '#..c...#...h.....#',
    '#.k....###########',
    '#......#....c....#',
    '#......D.........#',
    '#.+..$.#...U....>#',
    '##################'] },
  4: { name: 'Smithy', map: [
    '####################',
    '#@..1..#...........#',
    '#...2..#.a...##....#',
    '#...3........##....#',
    '#......#...........#',
    '#..+...#.a..##..c..#',
    '#......#.......#####',
    '#...$..#.......G..>#',
    '####################'] },
  5: { name: 'Causeway', hold: 10, map: [
    '####################',
    '#@....#......#.....#',
    '#.T...#..B...#..h..#',
    '#............L.....#',
    '#.....#..c...#..$..#',
    '#..$..#......#....>#',
    '####################'] },
  6: { name: 'Belfry', map: [
    '##################',
    '#@....#..........#',
    '#.+...#..........#',
    '#............W...#',
    '#.+...#..........#',
    '#..M..#.......####',
    '#.$...#.......G.>#',
    '##################'] },
  7: { name: 'Undercroft', map: [
    '####################',
    '#@....#......#.....#',
    '#.....#..N...#..a..#',
    '#............D.....#',
    '#..+..#......#..U..#',
    '#.....#..k...#....>#',
    '####################'] },
};

export default makeGame({ name: 'holdout', rules, levels });
