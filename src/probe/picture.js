// Pictures without any library: reads and writes PNG files, cuts, shrinks, and puts many small ones on one labelled sheet,
// because an AI can look at one sheet of twelve moments much quicker than at twelve files.
import zlib from 'node:zlib';

// A picture is { w, h, px }, with three bytes per pixel.
export function decode(file, name = '') {
  if (name.endsWith('.rgb')) { // width, height, and the colors line by line from the bottom
    const w = file.readInt32LE(0), h = file.readInt32LE(4), px = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) file.copy(px, y * w * 3, 8 + (h - 1 - y) * w * 3, 8 + (h - y) * w * 3);
    return { w, h, px };
  }
  if (file.readUInt32BE(0) !== 0x89504e47) throw new Error('This is not a PNG file.');
  const parts = [];
  let w = 0, h = 0, kind = 0;
  for (let at = 8; at < file.length;) {
    const size = file.readUInt32BE(at), name = file.toString('latin1', at + 4, at + 8), data = file.subarray(at + 8, at + 8 + size);
    if (name === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); kind = data[9]; if (data[8] !== 8 || ![0, 2, 6].includes(kind) || data[12]) throw new Error('This kind of PNG file is not supported.'); }
    if (name === 'IDAT') parts.push(data);
    at += 12 + size;
  }
  const n = { 0: 1, 2: 3, 6: 4 }[kind], raw = zlib.inflateSync(Buffer.concat(parts)), line = w * n, all = Buffer.alloc(line * h), px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const how = raw[y * (line + 1)], from = y * (line + 1) + 1, to = y * line;
    for (let i = 0; i < line; i++) {
      const a = i >= n ? all[to + i - n] : 0, b = y ? all[to + i - line] : 0, c = i >= n && y ? all[to + i - line - n] : 0;
      let guess = 0;
      if (how === 1) guess = a; else if (how === 2) guess = b; else if (how === 3) guess = (a + b) >> 1; else if (how === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      all[to + i] = raw[from + i] + guess;
    }
  }
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) px[i * 3 + k] = all[i * n + (n === 1 ? 0 : k)];
  return { w, h, px };
}

const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const chunk = (name, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(name, 4, 'latin1'); data.copy(out, 8);
  let c = 0xffffffff;
  for (const b of out.subarray(4, 8 + data.length)) c = crcs[(c ^ b) & 255] ^ (c >>> 8);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
};
export function encode({ w, h, px }) {
  const head = Buffer.alloc(13), raw = Buffer.alloc((w * 3 + 1) * h);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  for (let y = 0; y < h; y++) { // each line as the difference from the one above, which packs well
    raw[y * (w * 3 + 1)] = 2;
    for (let i = 0; i < w * 3; i++) raw[y * (w * 3 + 1) + 1 + i] = px[y * w * 3 + i] - (y ? px[(y - 1) * w * 3 + i] : 0);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 7 })), chunk('IEND', Buffer.alloc(0))]);
}

export function blank(w, h, [r, g, b] = [24, 24, 28]) { const px = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i++) { px[i * 3] = r; px[i * 3 + 1] = g; px[i * 3 + 2] = b; } return { w, h, px }; }

// Cuts out a part. What is outside the picture stays dark.
export function cut(p, x, y, w, h) {
  x = Math.round(x); y = Math.round(y); w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const out = blank(w, h), left = Math.max(0, -x), right = Math.min(w, p.w - x);
  if (right > left) for (let j = Math.max(0, -y); j < Math.min(h, p.h - y); j++) p.px.copy(out.px, (j * w + left) * 3, ((j + y) * p.w + x + left) * 3, ((j + y) * p.w + x + right) * 3);
  return out;
}

// Another size. Each new pixel is the average of what it covers, so thin things do not disappear.
export function resize(p, w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (w === p.w && h === p.h) return p;
  // First every line, then every column.
  const share = (from, to) => Array.from({ length: to }, (_, i) => { const a = i * from / to, b = Math.max(a + 1e-6, (i + 1) * from / to), out = []; for (let k = Math.floor(a); k < Math.min(from, Math.ceil(b)); k++) out.push([k, (Math.min(b, k + 1) - Math.max(a, k)) / (b - a)]); return out; });
  const across = share(p.w, w), down = share(p.h, h), half = new Float32Array(w * p.h * 3), out = blank(w, h);
  for (let y = 0; y < p.h; y++) for (let x = 0; x < w; x++) for (const [i, f] of across[x]) for (let c = 0; c < 3; c++) half[(y * w + x) * 3 + c] += p.px[(y * p.w + i) * 3 + c] * f;
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) { let sum = 0; for (const [j, f] of down[y]) sum += half[j * w * 3 + x] * f; out.px[y * w * 3 + x] = Math.round(sum); }
  return out;
}

export function paste(to, p, x, y) { for (let j = 0; j < p.h; j++) if (y + j >= 0 && y + j < to.h) p.px.copy(to.px, ((y + j) * to.w + x) * 3, j * p.w * 3, (j * p.w + Math.min(p.w, to.w - x)) * 3); }

// The usual 5 x 7 letters: five columns each, the lowest bit on top.
const FONT = '00000000000000' + '5F0000' + '0007000700147F147F14242A7F2A12231308646236495620500008070300001C2241000041221C002A1C7F1C2A08083E080800807030000808080808000060600020100804023E5149453E00427F400072494949462141494D331814127F1027454545393C4A49493141211109073649494936464949291E00001400000040340000000814224114141414140041221408020159090' + '63E415D594E7C1211127C7F494949363E414141227F4141413E7F494949417F090909013E414151737F0808087F00417F41002040413F017F081422417F404040407F021C027F7F0408107F3E4141413E7F090909063E4151215E7F09192946264949493203017F01033F4040403F1F2040201F3F4038403F631408146303047804036159494D43007F4141410204081020004141417F04020102044040404040000307080020545478407F284444383844444428384444287F385454541800087E090218A4A49C787F0804047800447D40002040403D007F1028440000417F40007C047804787C080404783844444438FC1824241818242418FC7C08040408485454542404043F44243C4040207C1C2040201C3C4030403C44281028444C9090907C4464544C44000836410000007700000041360800' + '0201020402';
export function write(p, text, x, y, size = 2, [r, g, b] = [255, 255, 255]) {
  for (const c of String(text)) {
    const n = c.charCodeAt(0) - 32, at = n >= 0 && n < 95 ? n * 10 : 31 * 10;
    for (let i = 0; i < 5; i++) { const bits = parseInt(FONT.slice(at + i * 2, at + i * 2 + 2), 16); for (let j = 0; j < 8; j++) if (bits >> j & 1) for (let u = 0; u < size; u++) for (let v = 0; v < size; v++) { const X = x + i * size + u, Y = y + j * size + v; if (X >= 0 && X < p.w && Y >= 0 && Y < p.h) { const k = (Y * p.w + X) * 3; p.px[k] = r; p.px[k + 1] = g; p.px[k + 2] = b; } } }
    x += 6 * size;
  }
}

// Many pictures on one. `list`: [{ picture, label }], all of the same shape.
export function sheet(list, { title, wide = 1560, columns } = {}) {
  const gap = 6, bar = 20, top = title ? 30 : gap, { w, h } = list[0].picture;
  columns ??= Math.max(1, Math.min(list.length, Math.round(wide / Math.max(240, Math.min(w, 390)))));
  const cw = Math.min(w, Math.floor((wide - gap * (columns + 1)) / columns)), ch = Math.round(h * cw / w), rows = Math.ceil(list.length / columns), out = blank(gap + columns * (cw + gap), top + rows * (ch + bar + gap));
  if (title) write(out, title.slice(0, Math.floor((out.w - 12) / 12)), gap, 8, 2, [255, 214, 102]);
  list.forEach(({ picture, label }, i) => {
    const x = gap + (i % columns) * (cw + gap), y = top + Math.floor(i / columns) * (ch + bar + gap);
    write(out, String(label ?? '').slice(0, Math.floor(cw / 6)), x, y + 5, String(label ?? '').length * 12 > cw ? 1 : 2);
    paste(out, resize(picture, cw, ch), x, y + bar);
  });
  return out;
}
