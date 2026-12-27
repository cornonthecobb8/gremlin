import { parentPort, workerData } from 'node:worker_threads';
import { loadGame } from '../pool.js';
import { testLevel } from './level.js';
import { localDriver } from './local.js';

const { file, level, ticks, seed, first } = workerData;
const game = await loadGame(file);
parentPort.postMessage(await testLevel(() => localDriver(game, level), { ticks, seed, first }));
