// A small PNG reader, so the daily update needs nothing installed. Returns { w, h, px } with px as RGBA.
import { inflateSync } from "node:zlib";
export function decodePng(buf) {
  let at = 8, w, h, depth, type, laced, pal, clear; const data = [];
  while (at < buf.length) {
    const n = buf.readUInt32BE(at), kind = buf.toString("latin1", at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + n); at += n + 12;
    if (kind === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; laced = d[12]; } else if (kind === "PLTE") pal = d; else if (kind === "tRNS") clear = d; else if (kind === "IDAT") data.push(d); else if (kind === "IEND") break;
  }
  const raw = inflateSync(Buffer.concat(data)), chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], bits = chans * depth, step = Math.max(1, bits >> 3), px = new Uint8Array(w * h * 4); let p = 0;
  const pass = (x0, y0, dx, dy) => {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy); if (pw <= 0 || ph <= 0) return;
    const len = Math.ceil((pw * bits) / 8); let prev = new Uint8Array(len);
    for (let y = 0; y < ph; y++) {
      const f = raw[p++], row = Uint8Array.from(raw.subarray(p, p + len)); p += len;
      for (let i = 0; i < len; i++) { const a = i >= step ? row[i - step] : 0, b = prev[i], c = i >= step ? prev[i - step] : 0; let v = 0;
        if (f === 1) v = a; else if (f === 2) v = b; else if (f === 3) v = (a + b) >> 1; else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        row[i] += v; }
      for (let x = 0; x < pw; x++) {
        const get = (k) => depth === 8 ? row[x * chans + k] : depth === 16 ? row[(x * chans + k) * 2] : (row[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        const o = ((y0 + y * dy) * w + x0 + x * dx) * 4; let r, g, b, a = 255;
        if (type === 3) { const i = get(0); r = pal[i * 3]; g = pal[i * 3 + 1]; b = pal[i * 3 + 2]; if (clear && i < clear.length) a = clear[i]; }
        else if (chans < 3) { r = g = b = depth < 8 ? (get(0) * 255) / ((1 << depth) - 1) : get(0); if (chans === 2) a = get(1); } else { r = get(0); g = get(1); b = get(2); if (chans === 4) a = get(3); }
        px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
      }
      prev = row;
    }
  };
  if (laced) for (const q of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]) pass(...q); else pass(0, 0, 1, 1);
  return { w, h, px };
}
