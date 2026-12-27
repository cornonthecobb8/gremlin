// For pictures of web games: writes down everything that is drawn on every canvas since it was last wiped, together with the
// page around it, so that a real browser can draw the same frame (see develop.js). The game does not notice.
const STYLE = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'font', 'textAlign', 'textBaseline', 'direction', 'globalAlpha', 'globalCompositeOperation', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'imageSmoothingEnabled', 'filter', 'letterSpacing'];
const DRAW = ['beginPath', 'moveTo', 'lineTo', 'rect', 'roundRect', 'arc', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo', 'closePath', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'fill', 'stroke', 'clearRect', 'clip', 'putImageData', 'setLineDash', 'save', 'restore'];
const MOST = 60000; // a canvas that is never wiped

export function inkwell({ Context2D, Canvas, Picture, Element }) {
  const logs = new WeakMap(); // canvas -> { ops, said }
  const fresh = (c) => { const l = { ops: [], said: {} }; logs.set(c, l); return l; };
  // Does this cover the whole canvas, so that nothing below it can be seen any more?
  const wipes = (ctx, name, [x, y, w, h]) => {
    if (name !== 'clearRect' && (name !== 'fillRect' || ctx.globalAlpha < 1 || (ctx.globalCompositeOperation ?? 'source-over') !== 'source-over' || typeof ctx.fillStyle !== 'string' || /rgba|hsla|\/|transparent|^#(.{4}|.{8})$/i.test(ctx.fillStyle))) return false;
    const m = ctx.m, l = m[0] * x + m[4], r = m[0] * (x + w) + m[4], t = m[3] * y + m[5], b = m[3] * (y + h) + m[5];
    return !m[1] && !m[2] && Math.min(l, r) <= 0.5 && Math.min(t, b) <= 0.5 && Math.max(l, r) >= ctx.canvas.width - 0.5 && Math.max(t, b) >= ctx.canvas.height - 0.5;
  };
  // What a canvas looks like now is what was drawn on it up to now, also when it is drawn on again later.
  const now = (v) => v instanceof Canvas ? { log: logs.get(v) ?? fresh(v), n: (logs.get(v)?.ops.length ?? 0), w: v.width, h: v.height } : v;
  for (const name of DRAW) {
    const was = Context2D.prototype[name];
    Context2D.prototype[name] = function (...a) {
      let l = logs.get(this.canvas) ?? fresh(this.canvas);
      if (wipes(this, name, a)) l = fresh(this.canvas); else if (l.ops.length > MOST) { l.ops = l.ops.slice(MOST / 2); l.said = {}; }
      if (name !== 'save' && name !== 'restore') {
        for (const k of STYLE) if (this[k] !== undefined && this[k] !== l.said[k]) { l.said[k] = this[k]; l.ops.push(['=', k, now(this[k])]); }
        const m = this.m.join();
        if (m !== l.said.m) { l.said.m = m; l.ops.push(['setTransform', ...this.m]); }
      }
      l.ops.push([name, ...a.map(now)]);
      if (name === 'restore') l.said = {};
      return was.apply(this, a);
    };
  }
  const kinds = { createLinearGradient: 'linear', createRadialGradient: 'radial', createConicGradient: 'conic' };
  for (const [name, kind] of Object.entries(kinds)) Context2D.prototype[name] = (...a) => { const stops = []; return { kind, a, stops, addColorStop(at, color) { stops.push([at, color]); } }; };
  Context2D.prototype.createPattern = (picture, repeat) => ({ kind: 'pattern', a: [now(picture), repeat], stops: [], setTransform() {} });
  class Path2D { constructor(d) { this.d = typeof d === 'string' ? d : ''; this.steps = d?.steps?.slice() ?? []; if (d?.d) this.d = d.d; } addPath(p) { this.steps.push(...p.steps); } }
  for (const k of ['moveTo', 'lineTo', 'rect', 'roundRect', 'arc', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo', 'closePath']) Path2D.prototype[k] = function (...a) { this.steps.push([k, ...a]); };

  // Everything that is needed to draw the page as it is at this moment.
  function frame(document) {
    const numbers = new Map(), sheets = {};
    const sheet = (l, n) => { if (!numbers.has(l)) { const id = numbers.size; numbers.set(l, id); sheets[id] = null; sheets[id] = l.ops.slice(0).map((op) => op.map(value)); } return `${numbers.get(l)}:${n}`; };
    function value(v) {
      if (v === null || typeof v !== 'object') return typeof v === 'function' ? null : v;
      if (Array.isArray(v)) return v.map(value);
      if (v.log) return { canvas: sheet(v.log, v.n), w: v.w, h: v.h };
      if (v instanceof Picture) return { image: v.url };
      if (v.kind) return { kind: v.kind, a: v.a.map(value), stops: v.stops };
      if (v instanceof Path2D) return { path: v.steps, d: v.d };
      if (v.data instanceof Uint8ClampedArray) return v.data.length < 4e6 ? { pixels: Buffer.from(v.data).toString('base64'), w: v.width, h: v.height } : null;
      return null;
    }
    const safe = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const html = (n) => {
      if (n.nodeType === 3) return n.parentNode?.localName === 'style' ? n.data : safe(n.data);
      if (n.localName === 'script' || n.localName === 'audio' || n.localName === 'noscript') return '';
      const own = { ...n.attributes }, style = Object.entries(n.style).filter(([, v]) => v !== '' && v !== null && typeof v !== 'function').map(([k, v]) => (k === 'cssText' ? v : `${k.startsWith('--') ? k : kebab(k)}:${v}`)).join(';');
      delete own.style; delete own.id; delete own.class; delete own.hidden;
      for (const k of Object.keys(own)) if (/^on/.test(k)) delete own[k];
      if (n.id) own.id = n.id;
      if (n.className) own.class = n.className;
      if (style) own.style = style;
      if (n.hidden) own.hidden = '';
      if (n.open) own.open = '';
      if (n instanceof Picture && n.url) own.src = n.url;
      if (n.localName === 'input' && n.value) own.value = n.value;
      if (n instanceof Canvas) { own.width = n.width; own.height = n.height; const l = logs.get(n); if (l) own['data-ink'] = sheet(l, l.ops.length); }
      const inside = n.childNodes.map(html).join('');
      return `<${n.localName}${Object.entries(own).map(([k, v]) => ` ${k}="${safe(v)}"`).join('')}>${/^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(n.localName) ? '' : `${inside}</${n.localName}>`}`;
    };
    return { html: html(document.documentElement), sheets };
  }
  return { frame, Path2D };
}
