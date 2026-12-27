// Saves everything a running game remembers, and puts it back. See weave.js for how the variables are reached.
export const RECORD = Symbol('gremlin'), SELF = Symbol('this'); // on a function: which variables it can see, and its `this`
const plain = new Set([Object.prototype, null]), handled = new Set(['Array', 'Map', 'Set', 'Date', 'Function', 'Promise', 'Error', 'RegExp', 'WeakMap', 'WeakSet', 'WeakRef'].map((k) => globalThis[k].prototype));

export function runtime() {
  const latest = new Map(); // place in the source -> { record, times }
  const G = {
    env(up, id, n, at) { const r = { up, id, n, at }, l = latest.get(id); if (l) { l.record = r; l.times++; } else latest.set(id, { record: r, times: 1 }); return r; },
    fn(f, record, self) { f[RECORD] = record; if (self !== undefined) f[SELF] = self; return f; },
    waiting: { count: 0 }, // promises that somebody still waits for cannot be saved. lost: something was waiting from the start, and went on
    wait(v) { const early = G.waiting.normal === undefined; return Promise.resolve(v).then((q) => { if (early && G.waiting.normal !== undefined) G.waiting.lost = true; return q; }); },
  };
  const same = (v) => v, bind = Function.prototype.bind, then = Promise.prototype.then;
  Object.defineProperty(Function.prototype, 'bind', { configurable: true, writable: true, value(...args) { const f = bind.apply(this, args); f[RECORD] = { bound: [this, ...args] }; return f; } });
  const counted = (f, other) => (v) => { G.waiting.count--; if (typeof f === 'function') return f(v); return other(v); };
  Object.defineProperty(Promise.prototype, 'then', { configurable: true, writable: true, value(ok, no) { G.waiting.count++; return then.call(this, counted(ok, same), counted(no, (e) => { throw e; })); } });
  return { G, latest };
}

export function memory({ roots, skip, waiting }) {
  const known = new WeakMap(); // object -> what it was like the last time it was saved
  const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(a[i] !== a[i] && b[i] !== b[i])) return false; return true; };
  const share = (list, q) => { const k = known.get(q[1]); if (k && k[0] === q[0] && same(k[2], q[2]) && (q[0] !== 6 || same(k[3], q[3]))) { list.push(k); return; } known.set(q[1], q); list.push(q); };
  // Reads one variable. Some do not exist yet, which is an error in JavaScript.
  const read = (r, i) => { try { return r.at(i); } catch { return undefined; } };
  const getters = new WeakMap(); // object -> properties that are really functions
  const own = (o) => { // the properties of an object that hold a value
    const keys = Object.keys(o);
    if (o[RECORD] === undefined) return keys;
    let odd = getters.get(o);
    if (!odd) { odd = new Set(keys.filter((k) => !('value' in Object.getOwnPropertyDescriptor(o, k)))); getters.set(o, odd); }
    return odd.size ? keys.filter((k) => !odd.has(k)) : keys;
  };

  return {
    save() {
      const seen = new Set(), todo = [], list = [];
      let whole = waiting.count === (waiting.normal ?? 0);
      const visit = (v) => { if (v !== null && (typeof v === 'object' || typeof v === 'function') && !seen.has(v) && !skip.has(v)) { seen.add(v); todo.push(v); } };
      const record = (r) => { for (; r && !seen.has(r); r = r.up) { seen.add(r); if (r.bound) { r.bound.forEach(visit); return; } const vals = []; for (let i = 0; i < r.n; i++) { const v = read(r, i); vals.push(v); visit(v); } share(list, [4, r, vals]); } };
      const family = (o) => { for (let p = Object.getPrototypeOf(o); p && !plain.has(p) && !handled.has(p) && !seen.has(p) && !skip.has(p); p = Object.getPrototypeOf(p)) { seen.add(p); for (const k of Object.keys(p)) { const d = Object.getOwnPropertyDescriptor(p, k); visit(d.value); visit(d.get); visit(d.set); } if (Object.hasOwn(p, 'constructor')) visit(p.constructor); } };
      for (const v of roots()) if (v?.at && v?.n !== undefined) { v.look?.(); record(v); } else visit(v);
      while (todo.length) {
        const o = todo.pop();
        if (Array.isArray(o)) { const c = o.slice(); share(list, [0, o, c]); for (let i = 0; i < c.length; i++) { const v = c[i]; if (typeof v === 'object' || typeof v === 'function') visit(v); } continue; }
        if (o instanceof Map) { list.push([1, o, [...o]]); for (const [k, v] of o) { visit(k); visit(v); } continue; }
        if (o instanceof Set) { list.push([2, o, [...o]]); for (const v of o) visit(v); continue; }
        if (ArrayBuffer.isView(o)) { if (o.slice) list.push([3, o, o.slice()]); continue; }
        if (o instanceof Date) { list.push([5, o, o.getTime()]); continue; }
        if (o instanceof Promise || o instanceof WeakMap || o instanceof WeakSet || o instanceof RegExp || o instanceof ArrayBuffer) continue;
        if (o[Symbol.toStringTag] === 'Generator') { whole = false; continue; }
        if (o[RECORD]) record(o[RECORD]);
        if (typeof o === 'function' && o[SELF]) visit(o[SELF]);
        const keys = own(o);
        if (typeof o === 'function') { if (o.prototype && typeof o.prototype === 'object') for (const k of Object.keys(o.prototype)) visit(Object.getOwnPropertyDescriptor(o.prototype, k).value); if (!keys.length) { family(o); continue; } }
        const vals = new Array(keys.length);
        for (let i = 0; i < keys.length; i++) { const v = vals[i] = o[keys[i]]; if (typeof v === 'object' || typeof v === 'function') visit(v); }
        share(list, [6, o, keys, vals]);
        family(o);
      }
      list.whole = whole;
      return list;
    },
    load(list) {
      if (list.whole) waiting.count = waiting.normal ?? 0;
      for (const q of list) {
        const [kind, o, a, b] = q;
        if (kind === 0) { if (o.length !== a.length) o.length = a.length; for (let i = 0; i < a.length; i++) if (o[i] !== a[i]) o[i] = a[i]; }
        else if (kind === 6) {
          const now = own(o);
          let same = now.length === a.length;
          for (let i = 0; same && i < a.length; i++) same = now[i] === a[i];
          if (!same) for (const k of now) delete o[k]; // so that they come back in the same order
          for (let i = 0; i < a.length; i++) if (!same || o[a[i]] !== b[i] && b[i] === b[i]) o[a[i]] = b[i]; else if (b[i] !== b[i]) o[a[i]] = b[i];
        } else if (kind === 4) { if (o.look) { o.look(); for (let i = a.length; i < o.n; i++) if (o.at(i) !== undefined) o.drop(i); } for (let i = 0; i < a.length; i++) try { o.at(i, a[i], true); } catch { /* a variable that did not exist yet */ } }
        else if (kind === 1) { o.clear(); for (const [k, v] of a) o.set(k, v); }
        else if (kind === 2) { o.clear(); for (const v of a) o.add(v); }
        else if (kind === 3) o.set(a);
        else if (kind === 5) o.setTime(a);
      }
    },
  };
}
