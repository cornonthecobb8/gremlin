// Spreads rounds over the CPU cores.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { playRound } from './run.js';

export async function loadGame(file) {
  if (/\.(json|html?)$/i.test(file) || fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) return (await import('./engines/index.js')).loadSetup(file);
  const game = (await import(pathToFileURL(file).href)).default;
  const need = ['name', 'levels', 'actions', 'ticksPerSecond', 'create', 'step', 'observe', 'status', 'events',
    ...(game?.space === '3d' ? ['boxes', 'bottom', 'bodyRadius', 'bodyHeight'] : ['maxTicks', 'map', 'canMove'])];
  const missing = need.filter((k) => game?.[k] === undefined);
  if (missing.length) throw new Error(`${file} is not a Gremlin adapter. Its default export is missing: ${missing.join(', ')}. See docs/ADAPTER.md.`);
  return game;
}

export async function playAll(file, jobs, baseSeed) {
  if (!jobs.length) return [];
  const size = Math.max(5, Math.min(40, Math.ceil(jobs.length / 200)));
  const chunks = [];
  for (let i = 0; i < jobs.length; i += size) chunks.push(jobs.slice(i, i + size));
  const n = Math.min(Math.max(1, availableParallelism() - 1), chunks.length), done = [];
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { file, baseSeed, gremlin: true } });
    const next = () => { const c = chunks.shift(); if (c) w.postMessage(c); else w.terminate().then(resolve); };
    w.on('message', (records) => { done.push(...records); next(); });
    w.once('error', reject);
    next();
  })));
  return done.sort((a, b) => a.order - b.order);
}

if (!isMainThread && workerData?.gremlin) {
  const ready = loadGame(workerData.file);
  parentPort.on('message', async (jobs) => {
    const game = await ready;
    parentPort.postMessage(jobs.map((j) => ({ ...playRound(game, { ...j, baseSeed: workerData.baseSeed }).record, order: j.order, gear0: j.gear, dud: j.dud, kit: j.kit, kitDud: j.kitDud })));
  });
}
