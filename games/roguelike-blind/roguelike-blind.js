import { makeRoguelike } from './engine.js';

export const rules = {
  floors: 5,
  player: { hp: 8, damage: 2, cooldown: 5, moveEvery: 2, potionHeals: 4, restBetweenFloors: 1 },
  gold: { coin: 4, chest: 10 },
  shopFloors: [2, 4],
  prices: { potion: 12, steak: 25 },
  vaultChance: 0.5, potionChance: 0.4, hpPerFloor: 1, fasterPerFloor: 1,
  spawns: {
    1: ['goblin', 'goblin', 'archer', 'goblin'],
    2: ['goblin', 'archer', 'charger', 'goblin', 'goblin', 'archer'],
    3: ['charger', 'archer', 'goblin', 'charger', 'shaman', 'archer', 'goblin'],
    4: ['charger', 'archer', 'charger', 'goblin', 'shaman', 'archer', 'goblin', 'charger'],
  },
  enemies: {
    goblin: { hp: 6, damage: 2, windup: 5, cooldown: 7, moveEvery: 3, sight: 7, gold: 3 },
    archer: { hp: 4, damage: 2, windup: 8, cooldown: 13, moveEvery: 4, sight: 8, range: 6, gold: 4 },
    charger: { hp: 8, damage: 3, windup: 7, cooldown: 13, moveEvery: 4, sight: 8, range: 5, gold: 5 },
    shaman: { hp: 6, heals: 2, cooldown: 25, moveEvery: 4, sight: 6, range: 4, gold: 6 },
    warlock: { hp: 68, damage: 3, windup: 8, cooldown: 10, moveEvery: 3, sight: 30, maxMinions: 2, gold: 50 },
  },
  relics: {
    blade: { damage: 1 },          // hits harder
    gloves: { faster: 2 },         // attacks more often
    lens: { every: 3, times: 2 },  // every third hit is a big one
    plate: { blocks: 1 },          // takes less damage
    heart: { hp: 4 },              // more health
    fang: { kills: 2 },            // heals after kills
    thorns: { damage: 6 },         // hurts whoever hits you
    purse: { gold: 2 },            // more gold for the shop
  },
};

export default makeRoguelike({ name: 'roguelike-blind', rules });
