// Turns what a web game drew (see ink.js) into pictures, with a browser that is already on the computer. It is started without a
// window and with a profile of its own, so it has nothing to do with the browser that somebody may be using.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cut, decode } from '../../probe/picture.js';

const PLACES = { win32: ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe', 'Chromium/Application/chrome.exe', 'BraveSoftware/Brave-Browser/Application/brave.exe'], darwin: ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Chromium.app/Contents/MacOS/Chromium', 'Brave Browser.app/Contents/MacOS/Brave Browser'], linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'] };
export function findBrowser(own = process.env.GREMLIN_BROWSER) {
  if (own) { if (!fs.existsSync(own)) throw new Error(`There is no browser at ${own}.`); return own; }
  const dirs = process.platform === 'win32' ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA] : process.platform === 'darwin' ? ['/Applications', path.join(os.homedir(), 'Applications')] : (process.env.PATH ?? '').split(':');
  for (const name of PLACES[process.platform] ?? PLACES.linux) for (const d of dirs) if (d && fs.existsSync(path.join(d, name))) return path.join(d, name);
  throw new Error('Pictures of a web game need Edge, Chrome or another browser like them. Say where it is with the environment variable GREMLIN_BROWSER.');
}

// This runs in the browser: draws everything again, in the order in which the game did.
async function redraw(all) {
  const strip = document.getElementById('strip').getContext('2d');
  await Promise.all(all.map(async ({ sheets, urls }, i) => {
    const doc = document.querySelectorAll('iframe')[i].contentDocument, images = new Map(), made = new Map();
    await Promise.all(urls.map((u) => new Promise((ok) => { const p = new doc.defaultView.Image(); p.onload = p.onerror = ok; p.src = u; images.set(u, p); })));
    const canvasOf = (key, w, h) => { if (!made.has(key)) { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); made.set(key, c); fill(c, key); } return made.get(key); };
    const value = (v, ctx) => {
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
      if (v.canvas !== undefined) return canvasOf(v.canvas, v.w, v.h);
      if (v.image !== undefined) return images.get(v.image);
      if (v.kind === 'pattern') return ctx.createPattern(value(v.a[0], ctx), v.a[1] || 'repeat');
      if (v.kind) { const g = v.kind === 'linear' ? ctx.createLinearGradient(...v.a) : v.kind === 'radial' ? ctx.createRadialGradient(...v.a) : ctx.createConicGradient(...v.a); for (const [at, color] of v.stops) try { g.addColorStop(at, color); } catch {} return g; }
      if (v.path) { const p = new Path2D(v.d || undefined); for (const [k, ...a] of v.path) p[k](...a); return p; }
      if (v.pixels) return new ImageData(Uint8ClampedArray.from(atob(v.pixels), (c) => c.charCodeAt(0)), v.w, v.h);
      return null;
    };
    const fill = (c, key) => { const ctx = c.getContext('2d'), [id, n] = key.split(':'); for (const [k, ...a] of sheets[id].slice(0, Number(n))) try { if (k === '=') ctx[a[0]] = value(a[1], ctx); else ctx[k](...a.map((v) => value(v, ctx))); } catch {} };
    for (const c of doc.querySelectorAll('canvas[data-ink]')) fill(c, c.dataset.ink);
    // Where the game's canvas ended up on the page, written as colors next to the picture: two numbers up to 65535 in each three dots.
    const main = [...doc.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0], r = main?.getBoundingClientRect(), n = r ? [r.left + 1000, r.top + 1000, r.width, r.height, main.width, main.height] : [0, 0, 0, 0, 0, 0];
    n.forEach((v, k) => { v = Math.max(0, Math.min(65535, Math.round(v))); strip.fillStyle = `rgb(${v >> 8},${v & 255},77)`; strip.fillRect(k * 4, i * 4, 4, 4); });
  }));
}

// `frames`: [{ html, sheets, dir, width, height }], all of the same size. Returns [{ picture, main }], where `main` is the place of the game's canvas.
export async function develop(frames, browser = findBrowser()) {
  const out = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gremlin-browser-')), { width: W, height: H } = frames[0], columns = Math.max(1, Math.min(4, Math.floor(7680 / W))), rows = Math.max(1, Math.floor(6000 / H));
  try {
    for (let from = 0; from < frames.length; from += columns * rows) {
      const some = frames.slice(from, from + columns * rows), high = Math.ceil(some.length / columns) * H + some.length * 4, page = path.join(dir, `${from}.html`), shot = path.join(dir, `${from}.png`);
      const urls = (o, all = new Set()) => { if (o && typeof o === 'object') { if (typeof o.image === 'string') all.add(o.image); for (const v of Object.values(o)) urls(v, all); } return all; };
      const inside = (f) => f.html.replace(/<head[^>]*>/, (m) => `${m}<base href="${pathToFileURL(f.dir).href}/">`).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      const data = JSON.stringify(some.map((f) => ({ sheets: f.sheets, urls: [...urls(f.sheets)] }))).replaceAll('<', '\\u003c');
      fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000;overflow:hidden">${some.map((f, i) => `<iframe style="position:absolute;border:0;left:${(i % columns) * W}px;top:${Math.floor(i / columns) * H}px;width:${W}px;height:${H}px" srcdoc="${inside(f)}"></iframe>`).join('')}<canvas id="strip" width="24" height="${some.length * 4}" style="position:absolute;left:0;top:${high - some.length * 4}px"></canvas><script>${redraw};addEventListener('load',()=>redraw(${data}))</script>`);
      await new Promise((ok, no) => {
        const child = spawn(browser, ['--headless=new', '--disable-gpu', ...(process.env.CI ? ['--no-sandbox'] : []), // (many test machines do not allow the browser's own sandbox)
           '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--force-color-profile=srgb', '--force-device-scale-factor=1', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${path.join(dir, 'profile')}`, `--window-size=${columns * W},${high}`, '--virtual-time-budget=4000', `--screenshot=${shot}`, pathToFileURL(page).href], { stdio: ['ignore', 'ignore', 'pipe'] });
        let said = '';
        const timer = setTimeout(() => child.kill(), 90000);
        child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
        child.once('error', no);
        child.once('exit', () => { clearTimeout(timer); if (fs.existsSync(shot)) ok(); else no(new Error(`The browser made no picture. ${said.trim().split('\n').at(-1) ?? ''}`)); });
      });
      const all = decode(fs.readFileSync(shot));
      some.forEach((f, i) => {
        const at = (k) => { const p = ((high - some.length * 4 + i * 4 + 1) * all.w + k * 4 + 1) * 3; return all.px[p] * 256 + all.px[p + 1]; }, [x, y, w, h, cw, ch] = [0, 1, 2, 3, 4, 5].map(at);
        out.push({ picture: cut(all, (i % columns) * W, Math.floor(i / columns) * H, W, H), main: cw ? { x: x - 1000, y: y - 1000, w, h, width: cw, height: ch } : null });
      });
    }
    return out;
  } finally { for (let i = 0; i < 5; i++) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); break; } catch { /* the browser is still letting go of its files */ } }
}
