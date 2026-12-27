// node --expose-internals --experimental-vm-modules run.js: saves a page at many moments, goes back, and expects the same again.
const say = console.log.bind(console), exit = process.exit.bind(process), file = process.argv[1].replace(/run\.js$/, 'index.html');
const { openPage } = await import('../../../src/engines/web/page.js'), page = await openPage(file);
await page.settled(); page.waiting.normal = page.waiting.count;
const play = async (from, to) => {
  const out = [];
  for (let i = from; i < to; i++) {
    if (i % 17 === 3) page.key(true, { key: ' ', code: 'Space', keyCode: 32 }); if (i % 17 === 5) page.key(false, { key: ' ', code: 'Space', keyCode: 32 });
    page.frame(16.6875);
    if (page.waiting.count !== page.waiting.normal) await page.settled();
    out.push(globalThis.nowState);
  }
  return out;
};
const moments = [], all = [];
for (let i = 0; i < 200; i += 10) { moments.push([i, page.memory.save()]); all.push(...await play(i, i + 10)); }
let wrong = page.errors.length ? page.errors[0].join(' ') : new Set(all).size < 190 ? 'nothing happens on the page' : '';
for (const [i, m] of [...moments].reverse().concat(moments)) {
  if (!m.whole || wrong) continue;
  page.memory.load(m);
  const again = await play(i, Math.min(200, i + 40)), k = again.findIndex((s, n) => s !== all[i + n]);
  if (k >= 0) wrong = `saved at ${i}, different after ${k} frames:\n${all[i + k]}\n${again[k]}`;
}
if (moments.filter(([, m]) => m.whole).length < 15) wrong ||= 'most moments could not be saved';
say(wrong || 'ok');
exit(0);
