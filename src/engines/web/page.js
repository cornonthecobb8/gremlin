// A web page that only exists in memory: enough of a browser for a canvas game to run at full speed in Node.
// Time, luck, sound and the screen are all pretend, and nothing is ever drawn. The game's own code is real.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { weave } from './weave.js';
import { memory, runtime, RECORD } from './memory.js';
import { inkwell } from './ink.js';

const real = { Date, now: performance.now.bind(performance), setImmediate };
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const entities = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[k.toLowerCase()] ?? (k[0] === '#' ? String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1))) : m));

export async function openPage(file, { width = 1280, height = 720, level, draw } = {}) {
  const dir = path.dirname(file), html = fs.readFileSync(file, 'utf8'), W = globalThis, errors = [], skip = new Set();
  const { G, latest } = runtime();
  // Everything that has to be saved with the game: time, luck, and what waits to happen.
  const S = { clock: 0, ids: 0, timers: [], frames: [], luck: 1, on: {}, focus: null, moved: null, held: {} };
  const report = (e) => {
    const line = String(e?.stack ?? '').split('\n').find((l) => l.includes(SHOWN)) ?? '', at = new RegExp(`${SHOWN}([^:)]+:\\d+)`).exec(line)?.[1] ?? '';
    errors.push([e instanceof Error || e?.stack ? `${e.name}: ${e.message}` : String(e), at]);
  };
  const SHOWN = 'game://';
  const call = (f, self, ...args) => { try { const r = f.apply(self, args); if (r instanceof Promise) r.then(undefined, report); return r; } catch (e) { report(e); } };

  // ---- events ----
  class Event { constructor(type, init = {}) { this.type = type; this.bubbles = true; this.defaultPrevented = false; this.isTrusted = true; this.timeStamp = S.clock; Object.assign(this, init); } preventDefault() { this.defaultPrevented = true; } stopPropagation() { this.stopped = true; } stopImmediatePropagation() { this.stopped = this.cut = true; } composedPath() { return []; } getModifierState() { return false; } }
  const listen = (on, type, f, how) => { if (!f) return; const l = on[type] ??= []; if (!l.some((q) => q.f === f)) l.push({ f, once: how?.once === true }); };
  const unlisten = (on, type, f) => { if (on[type]) on[type] = on[type].filter((q) => q.f !== f); };
  const tell = (target, on, e) => {
    e.currentTarget = target;
    const h = target[`on${e.type}`];
    if (typeof h === 'function') call(h, target, e);
    for (const q of [...on[e.type] ?? []]) { if (e.cut) break; if (q.once) unlisten(on, e.type, q.f); if (typeof q.f === 'function') call(q.f, target, e); else if (q.f?.handleEvent) call(q.f.handleEvent, q.f, e); }
  };
  const dispatch = (target, e) => {
    e.target ??= target; e.srcElement ??= target; W.event = e;
    for (let n = target; n && n !== W; n = e.bubbles ? n.parentNode ?? (n === document ? null : n.isConnected ? document : null) : null) { tell(n, n.$on, e); if (e.stopped) return !e.defaultPrevented; }
    if (e.bubbles || target === W) tell(W, S.on, e);
    return !e.defaultPrevented;
  };

  // ---- elements ----
  const styleOf = () => Object.assign(Object.create({ setProperty(k, v) { this[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = String(v); }, getPropertyValue(k) { return this[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] ?? ''; }, removeProperty(k) { delete this[k]; } }), {});
  class ClassList { constructor() { this.list = []; } add(...c) { for (const q of c) if (!this.list.includes(q)) this.list.push(q); } remove(...c) { this.list = this.list.filter((q) => !c.includes(q)); } contains(c) { return this.list.includes(c); } toggle(c, on = !this.contains(c)) { if (on) this.add(c); else this.remove(c); return on; } replace(a, b) { this.remove(a); this.add(b); } get length() { return this.list.length; } toString() { return this.list.join(' '); } }
  class Element {
    constructor(tag) { this.localName = tag.toLowerCase(); this.nodeType = 1; this.id = ''; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = styleOf(); this.classList = new ClassList(); this.dataset = {}; this.$on = {}; this.hidden = false; this.value = ''; this.scrollTop = 0; }
    get tagName() { return this.localName.toUpperCase(); } get nodeName() { return this.tagName; }
    get className() { return this.classList.toString(); } set className(v) { this.classList.list = String(v).split(/\s+/).filter(Boolean); }
    get children() { return this.childNodes.filter((c) => c instanceof Element); } get childElementCount() { return this.children.length; }
    get firstChild() { return this.childNodes[0] ?? null; } get lastChild() { return this.childNodes.at(-1) ?? null; } get firstElementChild() { return this.children[0] ?? null; } get lastElementChild() { return this.children.at(-1) ?? null; }
    get parentElement() { return this.parentNode; } get ownerDocument() { return document; }
    get isConnected() { for (let n = this; n; n = n.parentNode) if (n === document.documentElement) return true; return false; }
    get nextElementSibling() { const s = this.parentNode?.children ?? []; return s[s.indexOf(this) + 1] ?? null; }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); } set textContent(v) { this.childNodes = v === '' || v == null ? [] : [new Text(String(v))]; }
    get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
    get innerHTML() { return this.childNodes.map((c) => c.outerHTML ?? c.textContent).join(''); } set innerHTML(v) { this.childNodes = []; parse(String(v), this); }
    get outerHTML() { return `<${this.localName}>${this.innerHTML}</${this.localName}>`; }
    insertAdjacentHTML(_, v) { parse(String(v), this); }
    setAttribute(k, v) { v = String(v); if (k === 'id') this.id = v; else if (k === 'class') this.className = v; else if (k === 'style') for (const p of v.split(';')) { const [a, ...b] = p.split(':'); if (b.length) this.style.setProperty(a.trim(), b.join(':').trim()); } else if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v; else if (k === 'hidden') this.hidden = true; else if (k === 'value') this.value = v; else if (/^on\w+$/.test(k)) this[k] = inline(v); this.attributes[k] = v; this.changed?.(k, v); }
    getAttribute(k) { return k === 'id' ? this.id || null : k === 'class' ? this.className : this.attributes[k] ?? null; } hasAttribute(k) { return this.getAttribute(k) !== null; }
    removeAttribute(k) { delete this.attributes[k]; if (k === 'hidden') this.hidden = false; } toggleAttribute(k, on = !this.hasAttribute(k)) { if (on) this.setAttribute(k, ''); else this.removeAttribute(k); }
    append(...list) { for (const c of list) this.appendChild(typeof c === 'object' ? c : new Text(String(c))); }
    prepend(...list) { for (const c of list.reverse()) this.insertBefore(typeof c === 'object' ? c : new Text(String(c)), this.childNodes[0]); }
    appendChild(c) { return this.insertBefore(c, null); }
    insertBefore(c, before) { if (c.localName === '#fragment') { for (const q of [...c.childNodes]) this.insertBefore(q, before); return c; } c.remove?.(); const i = before ? this.childNodes.indexOf(before) : -1; if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c); c.parentNode = this; if (c.localName === 'script' && c.attributes?.src) later.push(c); return c; }
    removeChild(c) { this.childNodes = this.childNodes.filter((q) => q !== c); c.parentNode = null; return c; } remove() { this.parentNode?.removeChild(this); }
    replaceChildren(...list) { for (const c of [...this.childNodes]) this.removeChild(c); this.append(...list); } replaceWith(c) { const p = this.parentNode; if (p) { p.insertBefore(c, this); this.remove(); } }
    contains(c) { for (; c; c = c.parentNode) if (c === this) return true; return false; } cloneNode() { const c = document.createElement(this.localName); for (const k in this.attributes) c.setAttribute(k, this.attributes[k]); c.innerHTML = this.innerHTML; return c; }
    all() { return this.children.flatMap((c) => [c, ...c.all()]); }
    matches(q) { return q.split(',').some((s) => fits(this, s.trim())); } closest(q) { for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(q)) return n; return null; }
    querySelector(q) { return this.all().find((n) => n.matches(q)) ?? null; } querySelectorAll(q) { return this.all().filter((n) => n.matches(q)); }
    getElementsByTagName(t) { return this.all().filter((n) => t === '*' || n.localName === t.toLowerCase()); } getElementsByClassName(c) { return this.all().filter((n) => c.split(' ').every((k) => n.classList.contains(k))); }
    addEventListener(t, f, how) { listen(this.$on, t, f, how); } removeEventListener(t, f) { unlisten(this.$on, t, f); } dispatchEvent(e) { return dispatch(this, e); }
    click() { dispatch(this, new Event('click', { button: 0, clientX: 0, clientY: 0 })); } focus() { S.focus = this; } blur() { if (S.focus === this) S.focus = null; }
    getBoundingClientRect() { const w = this.offsetWidth, h = this.offsetHeight; return { x: 0, y: 0, left: 0, top: 0, width: w, height: h, right: w, bottom: h }; }
    get offsetWidth() { return parseFloat(this.style.width) || (typeof this.width === 'number' ? this.width : width); } get offsetHeight() { return parseFloat(this.style.height) || (typeof this.height === 'number' ? this.height : height); }
    get clientWidth() { return this.offsetWidth; } get clientHeight() { return this.offsetHeight; } get offsetLeft() { return 0; } get offsetTop() { return 0; }
    scrollIntoView() {} setPointerCapture() {} releasePointerCapture() {} requestFullscreen() { return Promise.resolve(); } requestPointerLock() {} animate() { return { finished: Promise.resolve(), cancel() {}, play() {}, pause() {} }; }
    showModal() { this.open = true; } show() { this.open = true; } close() { this.open = false; } play() { return Promise.resolve(); } pause() {} load() {} canPlayType() { return ''; }
  }
  class Text { constructor(t) { this.nodeType = 3; this.data = t; this.parentNode = null; } get textContent() { return this.data; } set textContent(v) { this.data = String(v); } get nodeValue() { return this.data; } set nodeValue(v) { this.data = String(v); } remove() { this.parentNode?.removeChild(this); } }
  const fits = (n, s) => { // tag, #id, .class and [attribute], one inside the other
    const parts = s.split(/\s*>\s*|\s+/), one = (e, q) => { const m = /^([\w-]+|\*)?((?:[#.][\w-]+|\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?)*)$/.exec(q); if (!m) return false; if (m[1] && m[1] !== '*' && e.localName !== m[1].toLowerCase()) return false; return (m[2].match(/[#.][\w-]+|\[[^\]]+\]/g) ?? []).every((k) => k[0] === '#' ? e.id === k.slice(1) : k[0] === '.' ? e.classList.contains(k.slice(1)) : (([, a, , v]) => v === undefined ? e.hasAttribute(a) : e.getAttribute(a) === v)(/^\[([\w-]+)(=["']?([^"'\]]*)["']?)?\]$/.exec(k) ?? [])); };
    if (!one(n, parts.at(-1))) return false;
    let up = n.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) { while (up instanceof Element && !one(up, parts[i])) up = up.parentNode; if (!(up instanceof Element)) return false; up = up.parentNode; }
    return true;
  };
  const inline = (code) => { const f = vm.runInThisContext(`(function(event){${code}\n})`); return function (e) { return f.call(this, e); }; };

  // ---- the canvas: remembers what was drawn only when asked ----
  let film = null;
  const NOTHING = () => {}, mul = (m, a, b, c, d, e, f) => [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
  const gradient = () => ({ addColorStop: NOTHING });
  class Context2D {
    constructor(canvas) { this.canvas = canvas; this.m = [1, 0, 0, 1, 0, 0]; this.stack = []; this.fillStyle = '#000000'; this.strokeStyle = '#000000'; this.font = '10px sans-serif'; this.globalAlpha = 1; this.lineWidth = 1; this.textAlign = 'start'; this.textBaseline = 'alphabetic'; this.box = null; }
    save() { if (this.stack.length < 500) this.stack.push([this.m, this.fillStyle, this.strokeStyle, this.globalAlpha, this.font, this.textAlign, this.lineWidth, this.textBaseline]); }
    restore() { const s = this.stack.pop(); if (s) [this.m, this.fillStyle, this.strokeStyle, this.globalAlpha, this.font, this.textAlign, this.lineWidth, this.textBaseline] = s; }
    translate(x, y) { this.m = mul(this.m, 1, 0, 0, 1, x, y); } scale(x, y) { this.m = mul(this.m, x, 0, 0, y, 0, 0); } rotate(r) { const c = Math.cos(r), s = Math.sin(r); this.m = mul(this.m, c, s, -s, c, 0, 0); }
    transform(...a) { this.m = mul(this.m, ...a); } setTransform(a, ...r) { this.m = typeof a === 'object' && a ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a ?? 1, ...r.length ? r : [0, 0, 1, 0, 0]]; } resetTransform() { this.m = [1, 0, 0, 1, 0, 0]; } getTransform() { const [a, b, c, d, e, f] = this.m; return { a, b, c, d, e, f }; }
    note(what, x, y, w, h, style, text) { if (!film || !(this.globalAlpha > 0.02) || !this.canvas.isConnected) return; const m = this.m, xs = [m[0] * x + m[2] * y + m[4], m[0] * (x + w) + m[2] * (y + h) + m[4]], ys = [m[1] * x + m[3] * y + m[5], m[1] * (x + w) + m[3] * (y + h) + m[5]]; film.push([what, Math.min(...xs), Math.min(...ys), Math.abs(xs[1] - xs[0]), Math.abs(ys[1] - ys[0]), typeof style === 'string' ? `${style} ${this.globalAlpha === 1 ? '' : Math.round(this.globalAlpha * 20)}` : 'paint', text, this.canvas]); }
    fillRect(x, y, w, h) { if (film) this.note('rect', x, y, w, h, this.fillStyle); } strokeRect(x, y, w, h) { if (film) this.note('line', x, y, w, h, this.strokeStyle); }
    fillText(t, x, y) { if (film) this.note('text', x, y, 0, 0, this.fillStyle, String(t)); } strokeText() {}
    drawImage(i, ...a) { if (!film) return; const [x, y, w, h] = a.length >= 8 ? a.slice(4) : [a[0], a[1], a[2] ?? i?.width ?? 0, a[3] ?? i?.height ?? 0]; this.note('image', x, y, w, h, a.length >= 8 ? `${a[0]},${a[1]}` : String(i?.src ?? '')); }
    grow(x, y) { if (!film) return; const b = this.box; if (!b) this.box = [x, y, x, y]; else { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } }
    beginPath() { this.box = null; } moveTo(x, y) { this.grow(x, y); } lineTo(x, y) { this.grow(x, y); } rect(x, y, w, h) { this.grow(x, y); this.grow(x + w, y + h); } roundRect(x, y, w, h) { this.rect(x, y, w, h); } arc(x, y, r) { this.grow(x - r, y - r); this.grow(x + r, y + r); } ellipse(x, y, a, b) { this.grow(x - a, y - b); this.grow(x + a, y + b); } quadraticCurveTo(a, b, x, y) { this.grow(x, y); } bezierCurveTo(a, b, c, d, x, y) { this.grow(x, y); } arcTo(a, b, x, y) { this.grow(x, y); }
    fill() { if (film && this.box) this.note('shape', this.box[0], this.box[1], this.box[2] - this.box[0], this.box[3] - this.box[1], this.fillStyle); } stroke() { if (film && this.box) this.note('line', this.box[0], this.box[1], this.box[2] - this.box[0], this.box[3] - this.box[1], this.strokeStyle); }
    measureText(t) { const size = parseFloat(/(\d+(\.\d+)?)px/.exec(this.font)?.[1] ?? 10), w = String(t).length * size * 0.55; return { width: w, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: size * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.2 }; }
    createImageData(w, h) { if (typeof w === 'object') ({ width: w, height: h } = w); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; } getImageData(x, y, w, h) { return this.createImageData(w, h); }
    isPointInPath() { return false; } getLineDash() { return []; } getContextAttributes() { return {}; }
  }
  for (const k of ['clearRect', 'closePath', 'clip', 'putImageData', 'setLineDash', 'drawFocusIfNeeded', 'reset']) Context2D.prototype[k] = NOTHING;
  for (const k of ['createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern']) Context2D.prototype[k] = gradient;
  class Canvas extends Element {
    constructor() { super('canvas'); this.width = 300; this.height = 150; this.ctx = null; }
    changed(k, v) { if (k === 'width' || k === 'height') this[k] = parseInt(v) || 0; }
    getContext(kind) { if (kind !== '2d') { S.noDrawing = kind; return null; } return this.ctx ??= new Context2D(this); }
    toDataURL() { return 'data:,'; } toBlob(f) { setTimeout(() => f(null), 0); }
  }
  const sizeOf = (src) => { // of a picture on disk
    try { if (/^(data|blob|https?):/.test(src)) return [32, 32]; const b = fs.readFileSync(path.resolve(dir, decodeURI(src).split(/[?#]/)[0])); if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)]; const s = b.toString('latin1', 0, 2000), v = /viewBox=["'][\d.]+ [\d.]+ ([\d.]+) ([\d.]+)/.exec(s); return v ? [Number(v[1]), Number(v[2])] : [32, 32]; } catch { return null; }
  };
  class Picture extends Element {
    constructor(w, h) { super('img'); this.width = w ?? 0; this.height = h ?? 0; this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; this.url = ''; }
    get src() { return this.url; } set src(v) { this.url = String(v); const s = sizeOf(this.url); setTimeout(() => { this.complete = true; if (s) { this.naturalWidth = s[0]; this.naturalHeight = s[1]; this.width ||= s[0]; this.height ||= s[1]; } dispatch(this, new Event(s ? 'load' : 'error', { bubbles: false })); }, 0); }
    changed(k, v) { if (k === 'src') this.src = v; } decode() { return Promise.resolve(); }
  }
  class Sound extends Element { constructor(src) { super('audio'); this.src = src ?? ''; this.volume = 1; this.currentTime = 0; this.paused = true; this.loop = false; this.muted = false; this.readyState = 4; } cloneNode() { return new Sound(this.src); } }

  // Only for pictures: remember everything that is drawn.
  const ink = draw ? inkwell({ Context2D, Canvas, Picture, Element }) : null;

  // ---- reading the page ----
  const scripts = [], later = [];
  const parse = (text, into, whole) => {
    const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/gi;
    let at = 0, n = into, m;
    const say = (s) => { if (s && (s.trim() || !whole)) { const t = new Text(entities(s)); t.parentNode = n; n.childNodes.push(t); } };
    while ((m = re.exec(text))) {
      say(text.slice(at, m.index)); at = re.lastIndex;
      if (!m[2]) continue;
      const tag = m[2].toLowerCase();
      if (m[1]) { for (let q = n; q && q !== into.parentNode; q = q.parentNode) if (q.localName === tag) { if (q !== into) n = q.parentNode; break; } continue; }
      let e;
      if (whole && (tag === 'html' || tag === 'head' || tag === 'body')) e = tag === 'html' ? document.documentElement : document[tag];
      else e = document.createElement(tag);
      for (const a of m[3].matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) e.setAttribute(a[1].toLowerCase(), entities(a[2] ?? a[3] ?? a[4] ?? ''));
      if (!e.parentNode && e !== document.documentElement) { e.parentNode = n; n.childNodes.push(e); }
      if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'title') {
        const end = text.toLowerCase().indexOf(`</${tag}`, at), inner = text.slice(at, end < 0 ? text.length : end);
        const t = new Text(inner); t.parentNode = e; e.childNodes.push(t);
        if (tag === 'script' && whole) scripts.push({ e, inner, line: text.slice(0, at).split('\n').length - 1 });
        at = re.lastIndex = end < 0 ? text.length : text.indexOf('>', end) + 1;
      } else if (!VOID.has(tag) && !m[4]) n = e;
    }
    say(text.slice(at));
  };
  const document = {
    $on: {}, nodeType: 9, readyState: 'loading', hidden: false, visibilityState: 'visible', title: '', cookie: '', fullscreenElement: null, pointerLockElement: null, parentNode: null,
    get activeElement() { return S.focus ?? this.body; }, hasFocus: () => true, fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]), add() {}, check: () => true },
    createElement(t) { t = String(t).toLowerCase(); return t === 'canvas' ? new Canvas() : t === 'img' ? new Picture() : t === 'audio' ? new Sound() : new Element(t); }, createElementNS(_, t) { return this.createElement(t); }, createTextNode: (t) => new Text(String(t)), createDocumentFragment: () => new Element('#fragment'),
    getElementById(id) { return this.documentElement.all().find((e) => e.id === id) ?? null; }, querySelector(q) { return this.documentElement.matches(q) ? this.documentElement : this.documentElement.querySelector(q); }, querySelectorAll(q) { return this.documentElement.querySelectorAll(q); }, getElementsByTagName(t) { return this.documentElement.getElementsByTagName(t); }, getElementsByClassName(c) { return this.documentElement.getElementsByClassName(c); },
    addEventListener(t, f, how) { listen(this.$on, t, f, how); }, removeEventListener(t, f) { unlisten(this.$on, t, f); }, dispatchEvent(e) { return dispatch(this, e); }, exitFullscreen: () => Promise.resolve(), exitPointerLock() {},
  };
  document.documentElement = new Element('html'); document.head = new Element('head'); document.body = new Element('body');
  document.documentElement.append(document.head, document.body);

  // ---- the window ----
  // Something that can stand for anything: sound, vibration and so on.
  const anything = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' || k === Symbol.iterator ? undefined : k === 'currentTime' ? S.clock / 1000 : k === 'state' ? 'running' : k === 'length' ? 0 : anything), set: () => true, apply: () => anything, construct: () => anything, has: () => true });
  skip.add(anything);
  class Store { constructor() { this.data = {}; } getItem(k) { return this.data[k] ?? null; } setItem(k, v) { this.data[k] = String(v); } removeItem(k) { delete this.data[k]; } clear() { this.data = {}; } key(i) { return Object.keys(this.data)[i] ?? null; } get length() { return Object.keys(this.data).length; } }
  const timer = (every) => (f, ms = 0, ...args) => { const id = ++S.ids; S.timers.push({ id, at: S.clock + Math.max(every ? 1 : 0, Number(ms) || 0), f, args, every: every ? Math.max(1, Number(ms) || 0) : 0 }); return id; };
  const stop = (id) => { const i = S.timers.findIndex((t) => t.id === id); if (i >= 0) S.timers.splice(i, 1); };
  class PageDate extends real.Date { constructor(...a) { if (a.length) super(...a); else super(PageDate.now()); } static now() { return 1.7e12 + Math.floor(S.clock); } }
  const luck = () => { let t = (S.luck = (S.luck + 0x6d2b79f5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const local = (url) => path.resolve(dir, decodeURI(String(url)).split(/[?#]/)[0]);
  class Watcher { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  const stores = [new Store(), new Store()];
  const give = {
    window: W, self: W, top: W, parent: W, frames: W, document, Event, Element, HTMLElement: Element, HTMLCanvasElement: Canvas, HTMLImageElement: Picture, Node: Element, Image: Picture, Audio: Sound, Date: PageDate, localStorage: stores[0], sessionStorage: stores[1],
    CustomEvent: Event, KeyboardEvent: Event, MouseEvent: Event, PointerEvent: Event, TouchEvent: Event, UIEvent: Event, FocusEvent: Event, WheelEvent: Event, CanvasRenderingContext2D: Context2D, OffscreenCanvas: class extends Canvas { constructor(w, h) { super(); this.width = w; this.height = h; } },
    innerWidth: width, innerHeight: height, outerWidth: width, outerHeight: height, devicePixelRatio: 1, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, isSecureContext: false, origin: 'null', name: '', closed: false,
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, orientation: { type: 'landscape-primary', lock: () => Promise.resolve() } }, history: { pushState() {}, replaceState() {}, back() {}, length: 1 },
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', platform: 'Win32', language: 'en-US', languages: ['en-US'], maxTouchPoints: 0, onLine: true, hardwareConcurrency: 4, getGamepads: () => [null, null, null, null], vibrate: () => false, clipboard: { writeText: () => Promise.resolve() } },
    location: { href: `file:///${path.basename(file)}`, protocol: 'file:', host: '', hostname: '', pathname: `/${path.basename(file)}`, search: '', hash: '', origin: 'null', reload() { S.reload = true; }, assign() { S.reload = true; }, replace() { S.reload = true; } },
    performance: { now: () => S.clock, timeOrigin: 1.7e12, mark() {}, measure() {}, getEntriesByName: () => [], getEntriesByType: () => [] }, matchMedia: (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {} }), getComputedStyle: (e) => e?.style ?? styleOf(),
    requestAnimationFrame: (f) => { const id = ++S.ids; S.frames.push({ id, f }); return id; }, cancelAnimationFrame: (id) => { S.frames = S.frames.filter((q) => q.id !== id); }, requestIdleCallback: (f) => W.setTimeout(f, 1, { didTimeout: false, timeRemaining: () => 10 }),
    setTimeout: timer(false), setInterval: timer(true), clearTimeout: stop, clearInterval: stop, setImmediate: undefined, clearImmediate: undefined,
    addEventListener: (t, f, how) => listen(S.on, t, f, how), removeEventListener: (t, f) => unlisten(S.on, t, f), dispatchEvent: (e) => dispatch(W, e),
    alert() {}, confirm: () => true, prompt: () => '', open: () => null, close() {}, focus() {}, blur() {}, scrollTo() {}, scroll() {}, print() {}, getSelection: () => null,
    AudioContext: anything, webkitAudioContext: anything, OfflineAudioContext: anything, speechSynthesis: anything, SpeechSynthesisUtterance: anything, Path2D: ink?.Path2D ?? class { moveTo() {} lineTo() {} rect() {} arc() {} closePath() {} ellipse() {} addPath() {} roundRect() {} quadraticCurveTo() {} bezierCurveTo() {} },
    ResizeObserver: Watcher, IntersectionObserver: Watcher, MutationObserver: Watcher, FontFace: class { load() { return Promise.resolve(this); } }, Worker: undefined, WebSocket: undefined, process: undefined, Buffer: undefined, global: undefined, require: undefined,
    fetch: (url) => { let b; try { b = fs.readFileSync(local(url?.url ?? url)); } catch { return Promise.reject(new TypeError('Failed to fetch')); } return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(b)), text: () => Promise.resolve(b.toString()), arrayBuffer: () => Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), blob: () => Promise.resolve(anything) }); },
    console: Object.fromEntries(['log', 'info', 'warn', 'debug', 'error', 'table', 'group', 'groupEnd', 'groupCollapsed', 'time', 'timeEnd', 'assert', 'trace', 'count', 'dir', 'clear'].map((k) => [k, NOTHING])), $G: G,
  };
  for (const [k, v] of Object.entries(give)) Object.defineProperty(W, k, { value: v, writable: true, configurable: true, enumerable: false });
  Object.defineProperty(Math, 'random', { value: luck, writable: true, configurable: true });
  const base = new Set([...Object.getOwnPropertyNames(W), 'event']);

  // ---- running it ----
  const settled = async () => { for (let i = 0; i < 50; i++) { const before = G.waiting.count; await null; await null; if (!G.waiting.count || i > 6 && G.waiting.count === before) return; } };
  const tops = [], modules = new Map(), sources = [];
  const prepare = (text, name, module, line = 0) => { sources.push(text); const w = weave(text, { module, file: name }); tops.push(...w.meta.filter((m) => m[2] === 'top').map((m) => m[0])); for (const [id, list, , maker] of w.meta) { names.set(id, list); if (maker) makers.set(id, maker); } return { text: w.text, how: { filename: SHOWN + name, lineOffset: line } }; };
  const names = new Map(), makers = new Map(); // place in the source -> its variables, and the name of the function
  const linkTo = async (spec, from) => { if (/^(https?:|[^./])/.test(spec)) throw new Error(`Gremlin cannot load "${spec}": only files next to the game work.`); const f = path.resolve(path.dirname(from.where), spec); if (!modules.has(f)) { const p = prepare(fs.readFileSync(f, 'utf8'), path.relative(dir, f).replaceAll('\\', '/'), true); const m = new vm.SourceTextModule(p.text, { identifier: p.how.filename }); m.where = f; modules.set(f, m); } return modules.get(f); };
  const run = async ({ e, inner, line }) => {
    const src = e.attributes.src, type = e.attributes.type ?? '', module = type === 'module';
    if (type && !module && !/javascript/i.test(type)) return;
    if (src && /^(https?:)?\/\//.test(src)) throw new Error(`The page needs ${src}, and Gremlin never goes online. Put a copy next to the page and point to that.`);
    const name = src ? src.split(/[?#]/)[0] : path.basename(file), text = src ? fs.readFileSync(local(src), 'utf8') : inner;
    const p = prepare(text, name, module, src ? 0 : line);
    try {
      if (module) { const m = new vm.SourceTextModule(p.text, { identifier: p.how.filename, lineOffset: p.how.lineOffset }); m.where = src ? local(src) : file; await m.link(linkTo); await m.evaluate(); } else new vm.Script(p.text, p.how).runInThisContext();
    } catch (err) { report(err); }
    await settled();
  };
  parse(html, document.documentElement, true);
  for (const e of document.documentElement.all()) if (e.id && !(e.id in W)) { Object.defineProperty(W, e.id, { value: e, writable: true, configurable: true, enumerable: false }); base.add(e.id); }
  const isLate = (s) => s.e.attributes.type === 'module' && s.e.attributes.async === undefined || s.e.attributes.defer !== undefined && s.e.attributes.src;
  for (const s of scripts) if (!isLate(s)) await run(s);
  document.readyState = 'interactive';
  for (const s of scripts) if (isLate(s)) await run(s);
  for (const e of later.splice(0)) { await run({ e, inner: '', line: 0 }); dispatch(e, new Event('load', { bubbles: false })); }
  dispatch(document, new Event('DOMContentLoaded')); await settled();
  document.readyState = 'complete';
  if (document.body.onload) call(document.body.onload, W, new Event('load'));
  dispatch(W, new Event('load', { bubbles: false })); await settled();

  // ---- what the bridge uses ----
  const handlers = Object.getOwnPropertyNames(W).filter((k) => /^on[a-z]+$/.test(k));
  const globals = { get: () => Object.keys(W).filter((k) => !base.has(k)) };
  // Global variables are properties of the window, which is far too big to save as a whole.
  // A game can also add variables to window while it runs. `look` finds them, and `drop` takes away what did not exist yet.
  const mine = { n: 0, up: null, id: 0, at: null, keys: [], count: 0, drop: (i) => { delete W[mine.keys[i]]; },
    look: () => { const all = Object.keys(W); if (all.length === mine.count) return; mine.count = all.length; for (const k of all) if (!base.has(k) && !mine.keys.includes(k)) mine.keys.push(k); mine.n = mine.keys.length; } };
  const refresh = () => { mine.keys = [...globals.get(), ...handlers, 'onkeydown', 'onkeyup', 'onclick', 'onblur', 'onfocus', 'onresize'].filter((k, i, l) => l.indexOf(k) === i); mine.n = mine.keys.length; mine.at = (k, v, w) => { if (w) { if (W[mine.keys[k]] !== v) W[mine.keys[k]] = v; return; } return W[mine.keys[k]]; }; };
  refresh();
  const mem = memory({ roots: () => [mine, ...tops.map((id) => latest.get(id)?.record).filter(Boolean), S, document, stores], skip, waiting: G.waiting });

  // Finds a variable of the game by its name, wherever it lives.
  const where = (name) => {
    // (Called with a value and `true`, it changes the variable.)
    const use = (id, i) => (v, w) => (w ? latest.get(id).record.at(i, v, true) : latest.get(id).record.at(i));
    for (const id of tops) { const i = names.get(id).indexOf(name); if (i >= 0 && latest.has(id)) return use(id, i); }
    if (globals.get().includes(name)) return (v, w) => (w ? (W[name] = v) : W[name]);
    for (const [id, l] of latest) if (!tops.includes(id) && l.times === 1) { const i = names.get(id).indexOf(name); if (i >= 0) return use(id, i); }
    for (const [id] of latest) if (!tops.includes(id)) { const i = names.get(id).indexOf(name); if (i >= 0) return use(id, i); }
    return null;
  };
  const found = new Map(), scope = new Proxy({}, { has: (_, k) => { if (typeof k !== 'string') return false; if (!found.has(k)) found.set(k, where(k)); return !!found.get(k); }, get: (_, k) => (typeof k === 'string' ? found.get(k)?.() : undefined), set: (_, k, v) => { found.get(k)?.(v, true); return true; } });
  return {
    S, errors, sources, document, memory: mem, refresh, settled, waiting: G.waiting, call, namesOf: (id) => names.get(id) ?? [], makerOf: (id) => makers.get(id),
    isHost: (o) => o === W || o === document || skip.has(o) || o instanceof Element || o instanceof Context2D || o instanceof Store || o === S,
    // The game's variables by name: those at the top of a file first, then those of functions that ran once.
    variables() {
      const out = new Map(), add = (k, get) => { if (!out.has(k)) out.set(k, get); };
      for (const id of tops) if (latest.has(id)) names.get(id).forEach((k, i) => add(k, () => latest.get(id).record.at(i)));
      for (const k of globals.get()) add(k, () => W[k]);
      for (const [id, l] of latest) if (!tops.includes(id) && l.times <= 3) names.get(id).forEach((k, i) => add(k, () => latest.get(id).record.at(i)));
      return out;
    },
    evaluator(code) { found.clear(); const f = vm.runInThisContext(`(function($s, $a){with($s){return (${code}\n)}})`); return (args) => f(scope, args); },
    // One frame of the screen, `ms` after the last one.
    frame(ms) {
      S.clock += ms;
      for (let guard = 0; guard < 10000; guard++) {
        let next = null;
        for (const t of S.timers) if (t.at <= S.clock + 1e-6 && (!next || t.at < next.at || t.at === next.at && t.id < next.id)) next = t;
        if (!next) break;
        if (next.every) next.at += next.every; else S.timers.splice(S.timers.indexOf(next), 1);
        if (typeof next.f === 'function') call(next.f, W, ...next.args); else if (typeof next.f === 'string') call(inline(next.f), W);
      }
      const now = S.frames; S.frames = [];
      for (const q of now) call(q.f, W, S.clock);
    },
    key(down, { key, code, keyCode }) { const target = S.focus?.isConnected ? S.focus : document.body; dispatch(target, new Event(down ? 'keydown' : 'keyup', { key, code, keyCode, which: keyCode, repeat: false, ctrlKey: false, shiftKey: key === 'Shift' && down, altKey: false, metaKey: false })); if (down && key.length === 1) dispatch(target, new Event('keypress', { key, code, keyCode, which: keyCode })); },
    click(e, x = 0, y = 0) { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) dispatch(e, new Event(t, { button: 0, buttons: 1, clientX: x, clientY: y, pageX: x, pageY: y, offsetX: x, offsetY: y, x, y, pointerId: 1, pointerType: 'mouse' })); },
    record(on) { const f = film; film = on ? [] : null; return f; },
    // The page as it is now, for a real browser.
    frame_: () => ({ ...ink.frame(document), dir, width, height }),
  };
}
