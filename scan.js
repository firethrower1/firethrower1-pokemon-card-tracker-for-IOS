"use strict";
/* Recognises a card from a photo by comparing its picture with every card in scan-data.bin.
   Each card is boiled down to 288 small numbers: a 12 x 16 grid of light and dark, and a 6 x 8 grid of two colours.
   Used by index.html, and by update-sealed.mjs to add new cards. Scan.kt in the Android app does the same sums. */
const Scan = (() => {
  const W = 60, H = 84, SIZE = 288, MIX = 1, ART = 1.6;
  // Shrinks a picture (RGBA) to 60 x 84 by averaging
  function shrink(px, w, h) {
    const out = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = Math.floor((x * w) / W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / W)), y0 = Math.floor((y * h) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
      let r = 0, g = 0, b = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = (j * w + i) * 4; r += px[k]; g += px[k + 1]; b += px[k + 2]; }
      const n = (x1 - x0) * (y1 - y0), o = (y * W + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
    return out;
  }
  // The card's numbers, reading the picture through a "pose": moved by dx, dy, scaled by sx, sy and turned by r
  const px = new Float32Array(12 * 16 * 3);
  function describe(s, dx = 0, dy = 0, sx = 1, sy = 1, r = 0) {
    const c = Math.cos(r), q = Math.sin(r), v = new Float32Array(SIZE); px.fill(0);
    for (let j = 0; j < 32; j++) for (let i = 0; i < 24; i++) {
      const X = ((i + 0.5) / 24 - 0.5) * W * sx, Y = ((j + 0.5) / 32 - 0.5) * H * sy;
      const x = Math.max(0, Math.min(W - 1.001, X * c - Y * q + W / 2 + dx * W - 0.5)), y = Math.max(0, Math.min(H - 1.001, X * q + Y * c + H / 2 + dy * H - 0.5));
      const x0 = Math.floor(x), y0 = Math.floor(y), a = x - x0, b = y - y0, k = (y0 * W + x0) * 3, o = ((j >> 1) * 12 + (i >> 1)) * 3;
      for (let t = 0; t < 3; t++) px[o + t] += ((s[k + t] * (1 - a) + s[k + 3 + t] * a) * (1 - b) + (s[k + W * 3 + t] * (1 - a) + s[k + W * 3 + 3 + t] * a) * b) / 4;
    }
    // Light and dark, with any smooth shadow across the card taken away
    let m = 0, gx = 0, gy = 0; for (let i = 0; i < 192; i++) { const l = px[i * 3] * 0.3 + px[i * 3 + 1] * 0.59 + px[i * 3 + 2] * 0.11, x = (i % 12) - 5.5, y = Math.floor(i / 12) - 7.5; v[i] = l; m += l; gx += l * x; gy += l * y; }
    m /= 192; gx /= 2288; gy /= 4080; let d = 0;
    for (let i = 0; i < 192; i++) { v[i] -= m + gx * ((i % 12) - 5.5) + gy * (Math.floor(i / 12) - 7.5); d += v[i] * v[i]; }
    d = Math.sqrt(d / 192) + 4; let n = 0;
    for (let i = 0; i < 192; i++) { const y = Math.floor(i / 12); v[i] = Math.max(-2, Math.min(2, v[i] / d)) * (y >= 2 && y < 9 ? ART : 1); n += v[i] * v[i]; }
    n = Math.sqrt(n) || 1; for (let i = 0; i < 192; i++) v[i] /= n;
    // Colour: how red and how blue, compared with how bright it is
    let mr = 0, mb = 0;
    for (let i = 0; i < 48; i++) { const y = Math.floor(i / 6) * 2, x = (i % 6) * 2; let r = 0, g = 0, b = 0; for (const o of [y * 12 + x, y * 12 + x + 1, y * 12 + x + 12, y * 12 + x + 13]) { r += px[o * 3]; g += px[o * 3 + 1]; b += px[o * 3 + 2]; } const l = (r + g + b) / 12; v[192 + i * 2] = (r / 4 - l) / (l + 20); v[193 + i * 2] = (b / 4 - l) / (l + 20); mr += v[192 + i * 2]; mb += v[193 + i * 2]; }
    mr /= 48; mb /= 48; d = 0; for (let i = 0; i < 48; i++) { v[192 + i * 2] -= mr; v[193 + i * 2] -= mb; d += v[192 + i * 2] ** 2 + v[193 + i * 2] ** 2; }
    d = Math.sqrt(d / 96) + 0.03; n = 0; for (let i = 0; i < 96; i++) { const y = Math.floor(i / 12); v[192 + i] = Math.max(-2, Math.min(2, v[192 + i] / d)) * (y >= 1 && y < 5 ? ART : 1); n += v[192 + i] ** 2; }
    n = Math.sqrt(n) || 1; for (let i = 192; i < SIZE; i++) v[i] *= MIX / n;
    n = Math.sqrt(1 + MIX * MIX); for (let i = 0; i < SIZE; i++) v[i] /= n;
    return v;
  }
  // Stored as 4 bits each, two to a byte
  function pack(v) { let m = 0; for (const x of v) m = Math.max(m, Math.abs(x)); const q = (x) => Math.max(-7, Math.min(7, Math.round((x / m) * 11))) + 8, out = new Uint8Array(SIZE / 2); for (let i = 0; i < SIZE; i += 2) out[i / 2] = (q(v[i]) << 4) | q(v[i + 1]); return out; }
  // The file: 4 bytes for the length of the list of ids, the ids with commas between, then 144 bytes for each card
  function open(buffer) {
    const n = new DataView(buffer).getUint32(0), ids = new TextDecoder().decode(new Uint8Array(buffer, 4, n)).split(","), raw = new Uint8Array(buffer, 4 + n);
    if (raw.length !== ids.length * 144) throw new Error("scan-data.bin is incomplete");
    const cards = new Int8Array(ids.length * SIZE), size = new Float32Array(ids.length);
    for (let k = 0; k < ids.length; k++) { let t = 0; for (let i = 0; i < 144; i++) { const b = raw[k * 144 + i], a = (b >> 4) - 8, c = (b & 15) - 8, o = k * SIZE + i * 2; cards[o] = a; cards[o + 1] = c; t += a * a + c * c; } size[k] = Math.sqrt(t) || 1; }
    return { ids, cards, size, raw };
  }
  function save({ ids, raw }) { const head = new TextEncoder().encode(ids.join(",")), out = new Uint8Array(4 + head.length + raw.length); new DataView(out.buffer).setUint32(0, head.length); out.set(head, 4); out.set(raw, 4 + head.length); return out; }
  const like = (book, k, v) => { let t = 0; const c = book.cards, o = k * SIZE; for (let i = 0; i < SIZE; i++) t += c[o + i] * v[i]; return t / book.size[k]; };
  // The cards most like the photo, best first: [{ id, score }]. A score of 1 is identical.
  function find(book, s, count = 12) {
    const poses = (rs, zs, ms) => rs.flatMap((r) => zs.flatMap((z) => ms.flatMap((x) => ms.map((y) => [x, y, z, z, r]))));
    const n = book.ids.length, best = new Float32Array(n).fill(-1);
    // A quick look at everything, then a careful look at the likely ones
    for (const p of [...poses([0], [0.9, 0.97], [-0.025, 0.025]), ...poses([-0.05, 0.05], [0.94], [-0.02, 0.02]), [0, 0, 0.94, 0.94, 0], [0, 0, 1, 1, 0]]) { const v = describe(s, ...p); for (let k = 0; k < n; k++) { const t = like(book, k, v); if (t > best[k]) best[k] = t; } }
    let top = [...best.keys()].sort((a, b) => best[b] - best[a]).slice(0, 1500).map((k) => ({ k, score: best[k], pose: null }));
    for (const p of poses([-0.055, 0, 0.055], [0.86, 0.91, 0.96, 1.02], [-0.03, 0, 0.03])) { const v = describe(s, ...p); for (const c of top) { const t = like(book, c.k, v); if (t > c.score || !c.pose) { c.score = Math.max(t, c.score); c.pose = p; } } }
    top.sort((a, b) => b.score - a.score); top = top.slice(0, 30);
    for (const c of top) { // line each one up as well as it can be
      let p = c.pose, step = [0.015, 0.015, 0.025, 0.025, 0.027];
      for (let round = 0; round < 3; round++) { for (let a = 0; a < 5; a++) for (const d of [1, -1]) { const q = p.slice(); q[a] += d * step[a]; const t = like(book, c.k, describe(s, ...q)); if (t > c.score) { c.score = t; p = q; break; } } step = step.map((x) => x / 1.8); }
    }
    return top.sort((a, b) => b.score - a.score).slice(0, count).map((c) => ({ id: book.ids[c.k], score: c.score }));
  }
  return { W, H, shrink, describe, pack, open, save, find };
})();
if (typeof module !== "undefined") module.exports = Scan;
