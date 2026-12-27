// Every way to keep something in memory that Gremlin has to be able to save and put back.
const c = document.getElementById('c').getContext('2d');
let total = 0, [first, { second = 2 } = {}] = [1], nested = { list: [1, [2, 3]], when: new Date(5) };
const seen = new Map([['a', 1]]), names = new Set(['x']), numbers = new Float32Array(4);
const makeCounter = (step) => { let n = 0; const add = () => { n += step; return n; }; return { add, get now() { return n; } }; };
const counters = [1, 2, 3].map(makeCounter);
class Thing {
  static made = 0;
  #secret = 1;
  speed = 1;
  constructor(x) { this.x = x; Thing.made++; }
  get secret() { return this.#secret; }
  set secret(v) { this.#secret = v; }
  grow() { this.#secret *= 1.5; this.#secret %= 97; return this; }
}
class Runner extends Thing { grow() { super.grow(); this.x += this.speed; return this; } }
let things = [new Thing(1), new Runner(5)];
const loops = [];
for (let i = 0; i < 3; i++) loops.push(() => (i += 2) % 11);
let late = 0, steps = 0;
async function later() { await new Promise((done) => setTimeout(done, 50)); late++; } // while this waits, a moment cannot be saved
setInterval(() => { steps++; }, 70);
const bound = function (k) { this.total = (this.total ?? 0) + k; return this.total; }.bind({ total: 10 }, 3);
addEventListener('keydown', (e) => { if (e.code === 'Space') { window.pressed = (window.pressed ?? 0) + 1; if (window.pressed % 4 === 0) later(); things.push(new Runner(Math.random() * 100)); if (things.length > 6) things = things.slice(3); } });

function state() {
  return JSON.stringify([total, first, second, nested, [...seen], [...names], [...numbers], counters.map((q) => q.now), things.map((t) => [t.x, t.secret, t.constructor.name]), Thing.made, late, steps, window.pressed ?? null, document.getElementById('said').textContent]);
}
function frame(now) {
  total += Math.round(now) % 7;
  first++; second = first * 2; nested.list[1].push(total % 5); if (nested.list[1].length > 9) nested.list[1].length = 2; nested.when.setTime(total);
  seen.set(`k${total % 13}`, total); if (seen.size > 8) seen.delete(seen.keys().next().value);
  if (names.has(total % 5)) names.delete(total % 5); else names.add(total % 5);
  numbers[total % 4] += Math.random();
  counters[total % 3].add();
  total += loops[total % 3]() + bound() % 3;
  for (const t of things) t.grow();
  document.getElementById('said').textContent = `${total}`;
  window.nowState = state();
  c.fillRect(total % 300, 0, 5, 5);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
