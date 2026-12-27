"use strict";
/* Rubik's cube solver for 2x2, 3x3, 4x4 and 5x5.

   A cube is one flat list of colours: 6 faces x N x N stickers, faces in the order U R F D L B.
   A colour is a number: 0 white (U), 1 red (R), 2 green (F), 3 yellow (D), 4 orange (L), 5 blue (B).
   A move is { a: axis 0-2 (x, y, z), l: layer 0..N-1, t: quarter turns 1-3 }, clockwise when seen from the R, U or F side.

   How it solves:
     2x2       shortest possible solution, by searching with lookup tables
     3x3       Kociemba's two-phase method, which keeps looking for a shorter answer for a few seconds
     4x4, 5x5  the shortest answer if it is 6 moves or fewer. Otherwise build the centres, pair up the edges and finish it
               as a 3x3, in several ways, and keep the shortest */
const Cube = (() => {
  /* ---------- geometry ---------- */
  const geoCache = {};
  function geo(n) {
    if (geoCache[n]) return geoCache[n];
    const m = n - 1, stickers = [], find = new Map();
    const at = [(r, c) => [c, m, r], (r, c) => [m, m - r, m - c], (r, c) => [c, m - r, m], (r, c) => [c, 0, m - r], (r, c) => [0, m - r, c], (r, c) => [m - c, m - r, 0]];
    const normal = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
    for (let f = 0; f < 6; f++) for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const s = { p: at[f](r, c), d: normal[f], f };
      find.set(s.p.join() + "|" + s.d.join(), stickers.length); stickers.push(s);
    }
    const spin = [([x, y, z], k) => [x, z, k - y], ([x, y, z], k) => [k - z, y, x], ([x, y, z], k) => [y, k - x, z]];
    const from = [0, 1, 2].map((a) => Array.from({ length: n }, (_, l) => {
      const q = Uint8Array.from(stickers.keys());
      stickers.forEach((s, i) => { if (s.p[a] === l) q[find.get(spin[a](s.p, m).join() + "|" + spin[a](s.d, 0).join())] = i; });
      const h = q.map((_, i) => q[q[i]]);
      return [null, q, h, q.map((_, i) => q[h[i]])];
    }));
    // Group stickers into pieces
    const pieces = new Map();
    stickers.forEach((s, i) => { const k = s.p.join(); if (!pieces.has(k)) pieces.set(k, []); pieces.get(k).push(i); });
    return (geoCache[n] = { n, stickers, from, pieces: [...pieces.values()] });
  }
  const turn = (n, s, mv) => { const q = geo(n).from[mv.a][mv.l][mv.t]; return Array.from(q, (i) => s[i]); };
  const run = (n, s, moves) => moves.reduce((x, mv) => turn(n, x, mv), s);
  const solved = (n) => Array.from({ length: 6 * n * n }, (_, i) => Math.floor(i / (n * n)));
  const isSolved = (n, s) => s.every((c, i) => c === s[Math.floor(i / (n * n)) * n * n]);

  /* ---------- turning colours into pieces ---------- */
  class CubeError extends Error {}
  const PLACE = ["top", "right", "front", "bottom", "left", "back"], NAMES = ["white", "red", "green", "yellow", "orange", "blue"];
  const CORNERS = "URF UFL ULB UBR DFR DLF DBL DRB".split(" "), EDGES = "UR UF UL UB DR DF DL DB FR FL BL BR".split(" ");
  const F = "URFDLB";
  // Sticker numbers for each corner and middle edge spot, in the letter order above
  const spotCache = {};
  function spots(n) {
    if (spotCache[n]) return spotCache[n];
    const g = geo(n), byFaces = (len, mid) => {
      const out = {};
      for (const p of g.pieces) if (p.length === len && (!mid || g.stickers[p[0]].p.includes((n - 1) / 2))) out[p.map((i) => F[g.stickers[i].f]).sort().join("")] = p;
      return (name) => [...name].map((ch) => out[[...name].sort().join("")].find((i) => F[g.stickers[i].f] === ch));
    };
    return (spotCache[n] = { corners: CORNERS.map(byFaces(3)), edges: n % 2 ? EDGES.map(byFaces(2, true)) : [] });
  }
  const identify = (names) => { const m = new Map(); names.forEach((s, j) => { for (let o = 0; o < s.length; o++) m.set([...s].map((_, k) => F.indexOf(s[(k + s.length - o) % s.length])).join(), [j, o]); }); return m; };
  const cornerId = identify(CORNERS), edgeId = identify(EDGES);
  function readPieces(list, s, ids, word) {
    const p = [], o = [];
    for (const spot of list) {
      const hit = ids.get(spot.map((i) => s[i]).join()), where = spot.map((i) => PLACE[Math.floor(i / (s.length / 6))]).join(", ").replace(/, ([^,]*)$/, " and $1");
      if (!hit) throw new CubeError(`Look at the ${word} where the ${where} meet. It has ${spot.map((i) => NAMES[s[i]]).join(", ").replace(/, ([^,]*)$/, " and $1")}, which can't be together. One of those sides may be painted wrong or turned round.`);
      if (p.includes(hit[0])) throw new CubeError(`Two ${word}s have the same colours. Check the ${word}s.`);
      p.push(hit[0]); o.push(hit[1]);
    }
    return [p, o];
  }
  const parity = (p) => { let x = 0; for (let i = 0; i < p.length; i++) for (let j = 0; j < i; j++) if (p[j] > p[i]) x ^= 1; return x; };
  const total = (a) => a.reduce((x, y) => x + y, 0);
  function readCorners(n, s) {
    const [cp, co] = readPieces(spots(n).corners, s, cornerId, "corner");
    if (total(co) % 3) throw new CubeError("One corner is twisted round. Check the corners, or twist one on the real cube.");
    return [cp, co];
  }
  function readThree(n, s) {
    const [cp, co] = readCorners(n, s), [ep, eo] = readPieces(spots(n).edges, s, edgeId, "edge");
    if (total(eo) % 2) throw new CubeError("One edge is flipped over. Check the edges.");
    return { cp, co, ep, eo };
  }

  /* ---------- 3x3: two-phase search ---------- */
  const FACE_MOVE = [[1, 1], [0, 1], [2, 1], [1, 0], [0, 0], [2, 0]]; // U R F D L B -> [axis, far side?]
  const faceTurn = (n, f, t) => ({ a: FACE_MOVE[f][0], l: FACE_MOVE[f][1] ? n - 1 : 0, t: FACE_MOVE[f][1] ? t : 4 - t });
  const times = (a, b) => ({ cp: b.cp.map((i) => a.cp[i]), co: b.cp.map((i, k) => (a.co[i] + b.co[k]) % 3), ep: b.ep.map((i) => a.ep[i]), eo: b.ep.map((i, k) => (a.eo[i] + b.eo[k]) % 2) });
  const rank = (p) => { let r = 0; for (let i = 0; i < p.length; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; r = r * (p.length - i) + c; } return r; };
  const unrank = (r, n) => { const d = [], left = [...Array(n).keys()]; for (let i = 1; i <= n; i++) { d.unshift(r % i); r = Math.floor(r / i); } return d.map((k) => left.splice(k, 1)[0]); };
  const digits = (v, b, n) => { const o = Array(n).fill(0); let s = 0; for (let i = n - 2; i >= 0; i--) { o[i] = v % b; s += o[i]; v = Math.floor(v / b); } o[n - 1] = (b - (s % b)) % b; return o; };
  const number = (o, b) => o.slice(0, -1).reduce((v, x) => v * b + x, 0);
  let T = null;
  function tables() {
    if (T) return T;
    const id = { cp: [...Array(8).keys()], co: Array(8).fill(0), ep: [...Array(12).keys()], eo: Array(12).fill(0) };
    const moves = [];
    for (let f = 0; f < 6; f++) for (let t = 1; t < 4; t++) moves.push(readThree(3, turn(3, solved(3), faceTurn(3, f, t))));
    const masks = [], maskNo = {};
    for (let m = 0; m < 4096; m++) { let c = 0; for (let i = 0; i < 12; i++) c += (m >> i) & 1; if (c === 4) { maskNo[m] = masks.length; masks.push(m); } }
    const maskOf = (ep) => maskNo[ep.reduce((m, e, i) => (e > 7 ? m | (1 << i) : m), 0)];
    const table = (size, list, make, read) => { const t = new Uint16Array(size * list.length); for (let i = 0; i < size; i++) { const c = make(i); list.forEach((mv, k) => (t[i * list.length + k] = read(times(c, moves[mv])))); } return t; };
    const all = moves.map((_, i) => i), p2 = all.filter((i) => i < 3 || (i >= 9 && i < 12) || i % 3 === 1);
    const twist = table(2187, all, (v) => ({ ...id, co: digits(v, 3, 8) }), (c) => number(c.co, 3));
    const flip = table(2048, all, (v) => ({ ...id, eo: digits(v, 2, 12) }), (c) => number(c.eo, 2));
    const slice = table(495, all, (v) => { let a = 8, b = 0; return { ...id, ep: id.ep.map((i) => ((masks[v] >> i) & 1 ? a++ : b++)) }; }, (c) => maskOf(c.ep));
    const cperm = table(40320, p2, (v) => ({ ...id, cp: unrank(v, 8) }), (c) => rank(c.cp));
    const eperm = table(40320, p2, (v) => ({ ...id, ep: [...unrank(v, 8), 8, 9, 10, 11] }), (c) => rank(c.ep.slice(0, 8)));
    const sperm = table(24, p2, (v) => ({ ...id, ep: [...id.ep.slice(0, 8), ...unrank(v, 4).map((x) => x + 8)] }), (c) => rank(c.ep.slice(8).map((x) => x - 8)));
    // How many moves away from done every pair of (x, y) is
    const distances = (xt, yt, xs, ys, y0, k) => {
      const d = new Int8Array(xs * ys).fill(-1); let list = [y0]; d[y0] = 0;
      for (let depth = 1; list.length; depth++) {
        const next = [];
        for (const s of list) { const x = Math.floor(s / ys), y = s % ys; for (let m = 0; m < k; m++) { const q = xt[x * k + m] * ys + yt[y * k + m]; if (d[q] < 0) { d[q] = depth; next.push(q); } } }
        list = next;
      }
      return d;
    };
    const s0 = maskOf(id.ep);
    return (T = { maskOf, p2, twist, flip, slice, cperm, eperm, sperm, s0,
      dTwist: distances(twist, slice, 2187, 495, s0, 18), dFlip: distances(flip, slice, 2048, 495, s0, 18),
      dCorner: distances(cperm, sperm, 40320, 24, 0, 10), dEdge: distances(eperm, sperm, 40320, 24, 0, 10) });
  }
  // Skip turning the same face twice, and only try opposite faces in one order
  const pointless = (last, f) => last === f || last === f + 3;
  function solveThree(c, budget = 2500) {
    const t = tables(), stop = Date.now() + budget, path = [];
    const states = [c];
    let best = null;
    const phase2 = (cp, ep, sp, left, last, out) => {
      if (!cp && !ep && !sp) return true;
      if (Math.max(t.dCorner[cp * 24 + sp], t.dEdge[ep * 24 + sp]) > left) return false;
      for (let k = 0; k < 10; k++) {
        const mv = t.p2[k], f = Math.floor(mv / 3); if (pointless(last, f)) continue;
        out.push(mv);
        if (phase2(t.cperm[cp * 10 + k], t.eperm[ep * 10 + k], t.sperm[sp * 10 + k], left - 1, f, out)) return true;
        out.pop();
      }
      return false;
    };
    const phase1 = (tw, fl, sl, left, last) => {
      if (best && Date.now() > stop) return;
      if (!left) {
        if (tw || fl || sl !== t.s0) return;
        let s = c; for (const m of path) s = times(s, tables.moves[m]);
        const cp = rank(s.cp), ep = rank(s.ep.slice(0, 8)), sp = rank(s.ep.slice(8).map((x) => x - 8));
        const most = Math.min(best ? best.length - 1 - path.length : 18, best ? 10 : 18);
        for (let d = Math.max(t.dCorner[cp * 24 + sp], t.dEdge[ep * 24 + sp]); d <= most; d++) {
          const out = []; if (phase2(cp, ep, sp, d, last, out)) { best = [...path, ...out]; return; }
        }
        return;
      }
      for (let m = 0; m < 18; m++) {
        const f = Math.floor(m / 3); if (pointless(last, f)) continue;
        const a = t.twist[tw * 18 + m], b = t.flip[fl * 18 + m], s = t.slice[sl * 18 + m];
        if (t.dTwist[a * 495 + s] >= left || t.dFlip[b * 495 + s] >= left) continue;
        path.push(m); phase1(a, b, s, left - 1, f); path.pop();
      }
    };
    tables.moves ??= [...Array(18).keys()].map((m) => readThree(3, turn(3, solved(3), faceTurn(3, Math.floor(m / 3), (m % 3) + 1))));
    const tw = number(c.co, 3), fl = number(c.eo, 2), sl = t.maskOf(c.ep);
    for (let d = Math.max(t.dTwist[tw * 495 + sl], t.dFlip[fl * 495 + sl]); d < 21; d++) {
      if (best && (d >= best.length || Date.now() > stop)) break;
      phase1(tw, fl, sl, d, -1);
    }
    return best;
  }

  /* ---------- 2x2 ---------- */
  let small = null;
  function solveTwo(s) {
    // A 2x2 has no centres, so the back-bottom-left corner decides which colour belongs on which side.
    const spot = spots(2).corners, [d, b, l] = spot[6].map((i) => s[i]);
    readCorners(2, s);
    const face = []; face[d] = 3; face[b] = 5; face[l] = 4; face[(d + 3) % 6] = 0; face[(b + 3) % 6] = 2; face[(l + 3) % 6] = 1;
    const [cp, co] = readCorners(2, s.map((c) => face[c]));
    const t = tables();
    if (!small) {
      const cm = []; for (let f = 0; f < 3; f++) for (let q = 1; q < 4; q++) cm.push(readThree(3, turn(3, solved(3), faceTurn(3, f, q))));
      const spread = (start, step) => { const dist = new Map([[start, 0]]); let list = [start]; for (let k = 1; list.length; k++) { const next = []; for (const x of list) for (let m = 0; m < 9; m++) { const y = step(x, m); if (!dist.has(y)) { dist.set(y, k); next.push(y); } } list = next; } return dist; };
      const perm = new Map(), permStep = (x, m) => { const k = x * 9 + m; if (!perm.has(k)) { const p = unrank(x, 8); perm.set(k, rank(cm[m].cp.map((i) => p[i]))); } return perm.get(k); };
      const twistStep = (x, m) => t.twist[x * 18 + m];
      small = { permStep, twistStep, dp: spread(0, permStep), dt: spread(0, twistStep) };
    }
    const path = [], dig = (p, w, left, last) => {
      if (Math.max(small.dp.get(p), small.dt.get(w)) > left) return false;
      if (!left) return true;
      for (let m = 0; m < 9; m++) { const f = Math.floor(m / 3); if (f === last) continue; path.push(m); if (dig(small.permStep(p, m), small.twistStep(w, m), left - 1, f)) return true; path.pop(); }
      return false;
    };
    for (let k = 0; k < 12; k++) if (dig(rank(cp), number(co, 3), k, -1)) break;
    return path.map((m) => faceTurn(2, Math.floor(m / 3), (m % 3) + 1));
  }

  /* ---------- 4x4 and 5x5: centres and edges ---------- */
  const inverse = (list) => list.map((m) => ({ ...m, t: 4 - m.t })).reverse();
  const bigCache = {};
  function big(n) {
    if (bigCache[n]) return bigCache[n];
    const g = geo(n), m = n - 1, singles = [], inner = [];
    for (let a = 0; a < 3; a++) for (let l = 0; l < n; l++) { if (n === 5 && l === 2) continue; for (let t = 1; t < 4; t++) { const mv = { a, l, t }; singles.push([mv]); if (l && l < m) inner.push(mv); } }
    const outer = singles.map((x) => x[0]).filter((x) => x.l === 0 || x.l === m);
    const track = (idx, list) => { const no = new Map(idx.map((i, k) => [i, k])); return list.map((moves) => { let q = Array.from(g.stickers.keys()); for (const mv of moves) q = turn(n, q, mv); return { moves, q: Uint8Array.from(idx, (i) => no.get(q[i])) }; }); };
    // Centres: single turns, "slice, side, slice back", and 8-move swaps that only touch three centre pieces
    const centres = g.pieces.filter((p) => p.length === 1 && !(n === 5 && g.stickers[p[0]].p.filter((v) => v === 2).length === 2)).map((p) => p[0]);
    const swaps = [];
    // The middle layer is allowed here because every step puts it back, so the fixed centres don't move
    const slices = n === 5 ? [...inner, ...[0, 1, 2].flatMap((a) => [1, 2, 3].map((t) => ({ a, l: 2, t })))] : inner;
    for (const s of slices) for (const y of outer) if (y.a !== s.a) {
      swaps.push([s, y, ...inverse([s])]);
      for (const z of slices) if (z.a === s.a && z.t !== 2 && s.t !== 2) { const B = [y, z, ...inverse([y])]; swaps.push([s, ...B, ...inverse([s]), ...inverse(B)]); }
    }
    const moveC = track(centres, [...singles, ...swaps]);
    moveC.forEach((x) => (x.odd = x.moves.filter((v) => v.l && v.l < m && v.l !== (n - 1) / 2 && v.t !== 2).length % 2));
    const cHome = Uint8Array.from(centres, (i) => g.stickers[i].f);
    // Wings: one sticker from each of the 24 edge pieces that aren't in the middle of an edge
    const isWing = (p) => p.length === 2 && !g.stickers[p[0]].p.includes((n - 1) / 2);
    const mate = new Map(); g.pieces.forEach((p) => { if (p.length === 2) { mate.set(p[0], p[1]); mate.set(p[1], p[0]); } });
    const wings = [g.pieces.find(isWing)[0]];
    for (let k = 0; k < wings.length; k++) for (const [mv] of singles) { const j = g.from[mv.a][mv.l][mv.t][wings[k]]; if (!wings.includes(j)) wings.push(j); }
    const mids = n === 5 ? g.pieces.filter((p) => p.length === 2 && !isWing(p)).flat() : [];
    const same = (i, j) => { const a = g.stickers[i], b = g.stickers[j]; return a.f === b.f && g.stickers[mate.get(i)].f === g.stickers[mate.get(j)].f; };
    // The sticker each wing has to match: the middle edge beside it (5x5), or the other half of the edge (4x4)
    const next = Uint8Array.from(wings, (i) => n === 5 ? 24 + mids.findIndex((j) => same(i, j)) : wings.findIndex((j) => same(i, mate.get(j))));
    // Edge pairing steps start and end with a slice, so the centres are back in place after each one
    const pairs = [];
    for (const s of inner) for (const x of outer) if (x.a !== s.a) for (const y of outer) if (y.a === s.a) {
      pairs.push([s, x, y, ...inverse([x]), ...inverse([s])]);
      if (x.t !== 2) for (const z of outer) if (z.a !== s.a && z.a !== x.a && z.t !== 2) pairs.push([s, x, z, y, ...inverse([x]), ...inverse([z]), ...inverse([s])]);
    }
    const moveE = track([...wings, ...mids], [...outer.map((x) => [x]), ...pairs]);
    return (bigCache[n] = { g, centres, moveC, cHome, wings, mids, mate, next, moveE });
  }
  /* Looks at many positions side by side. Positions are kept by how many moves they took,
     and at each count only the most promising ones are carried on. */
  function beam(start, moves, score, width, odd0, look = (x) => x) {
    const levels = [[[{ s: start, h: score(start), odd: odd0, up: null, mv: null }], []]], seen = new Set();
    for (let len = 0; len < levels.length; len++) {
      const list = (levels[len] || []).flat().sort((a, b) => a.h - b.h); levels[len] = null;
      const used = [0, 0]; // both kinds of parity get their own share, so neither crowds the other out
      for (const node of list) {
        if (!node.h && !node.odd) { const out = []; for (let x = node; x.mv; x = x.up) out.unshift(...x.mv.moves); return out; }
        const key = node.odd + String.fromCharCode(...look(node.s)); if (seen.has(key)) continue;
        if (used[node.odd] >= width) continue;
        used[node.odd]++; seen.add(key);
        for (const mv of moves) {
          const s = new Uint8Array(node.s.length), q = mv.q; for (let i = 0; i < s.length; i++) s[i] = node.s[q[i]];
          const h = score(s), at = len + mv.moves.length, odd = node.odd ^ (mv.odd || 0), box = ((levels[at] ??= [[], []])[odd]);
          // Drop hopeless ones early to save memory
          if (box.length > width * 8) { box.sort((a, b) => a.h - b.h); box.length = width * 2; box.worst = box[box.length - 1].h; }
          if (box.worst !== undefined && h > box.worst) continue;
          box.push({ s, h, odd, up: node, mv });
        }
      }
    }
    return null;
  }
  /* Only a few turns away from solved: meet in the middle. Lists everything up to 3 turns from solved, then looks up to 3 turns
     from this cube for something on the list, so any answer of 6 turns or fewer is found, shortest first. */
  const nearCache = {};
  function solveNear(n, s) {
    const turns = []; for (let a = 0; a < 3; a++) for (let l = 0; l < n; l++) if (l * 2 !== n - 1) for (let t = 1; t < 4; t++) turns.push({ a, l, t });
    const key = (x) => String.fromCharCode(...x);
    const spread = (list, seen) => { const out = []; for (const x of list) for (const mv of turns) { if (x.mv && x.mv.a === mv.a && x.mv.l >= mv.l) continue; const y = { s: turn(n, x.s, mv), up: x, mv }, k = key(y.s); if (!seen.has(k)) { seen.set(k, y); out.push(y); } } return out; };
    const trail = (x) => { const out = []; for (; x.mv; x = x.up) out.unshift(x.mv); return out; };
    if (!nearCache[n]) { const root = { s: solved(n) }, seen = new Map([[key(root.s), root]]); let list = [root]; for (let k = 0; k < 3; k++) list = spread(list, seen); nearCache[n] = seen; }
    const root = { s }, seen = new Map([[key(s), root]]); let list = [root];
    for (let k = 0; k < 4; k++) {
      for (const x of list) { const hit = nearCache[n].get(key(x.s)); if (hit) return [...trail(x), ...inverse(trail(hit))]; }
      if (k < 3) list = spread(list, seen);
    }
    return null;
  }
  function solveBig(n, s0, budget = 5000) { // tries several ways and keeps the shortest
    const near = solveNear(n, s0); if (near) return near;
    const stop = Date.now() + budget; let best = null;
    for (const [wide, tall] of [[n === 4 ? 12 : 10, 4], [30, 12], [60, 24], [20, 40], [100, 40]]) {
      const start = Date.now(), r = bigWay(n, s0, wide, tall);
      const moves = tidy(n, r.moves); if (!best || moves.length < best.length) best = moves;
      if (Date.now() + (Date.now() - start) * 2 > stop) break;
    }
    return best;
  }
  function bigWay(n, s0, wide, tall) {
    const b = big(n); let s = s0.slice();
    const readWings = (s) => {
      const home = new Map(b.wings.map((i, k) => [b.g.stickers[i].f + "," + b.g.stickers[b.mate.get(i)].f, k])), seen = new Set();
      return b.wings.map((i) => {
        const k = home.get(s[i] + "," + s[b.mate.get(i)]);
        if (k === undefined) throw new CubeError("One edge has colours that can't be together. Check the edges.");
        if (seen.has(k)) throw new CubeError("Two edge pieces are the same. Check the edges."); seen.add(k); return k;
      });
    };
    // Check everything before the slow part
    let wing = readWings(s); readCorners(n, s);
    if (n === 5) { const t = readThree(5, s); if (parity(t.cp) !== parity(t.ep)) throw new CubeError("Two pieces are swapped. Check the corners and middle edges."); }
    const wrong = (c) => { let k = 0; for (let i = 0; i < c.length; i++) if (c[i] !== b.cHome[i]) k++; return k; };
    const out = beam(Uint8Array.from(b.centres, (i) => s[i]), b.moveC, wrong, wide, parity(wing));
    s = run(n, s, out);
    wing = readWings(s);
    const midNo = new Map(b.mids.map((i, k) => [b.g.stickers[i].f + "," + b.g.stickers[b.mate.get(i)].f, 24 + k]));
    const edges = Uint8Array.from([...wing, ...b.mids.map((i) => midNo.get(s[i] + "," + s[b.mate.get(i)]))]);
    const loose = (e) => { let k = 0; for (let i = 0; i < 24; i++) if (e[b.next[i]] !== b.next[e[i]]) k++; return k; };
    // All that matters is where each piece's partner is, so positions that agree on that count as the same
    const partners = (e) => { const at = new Uint8Array(48); for (let i = 0; i < e.length; i++) at[e[i]] = i; return Uint8Array.from({ length: 24 }, (_, i) => at[b.next[e[i]]]); };
    const pair = beam(edges, b.moveE, loose, tall, 0, partners);
    out.push(...pair); s = run(n, s, pair);
    // Now it behaves like a 3x3
    const pick = (s) => { const g3 = geo(3), at = new Map(b.g.stickers.map((x, i) => [x.p.join() + "|" + x.f, i])), k = [0, n === 5 ? 2 : 1, n - 1]; return g3.stickers.map((x) => s[at.get(x.p.map((v) => k[v]).join() + "|" + x.f)]); };
    let three = readThree(3, pick(s));
    if (parity(three.cp) !== parity(three.ep)) { // Only happens on a 4x4: swap two edges
      const r = { a: 0, l: 2, t: 2 }, u = { a: 1, l: 3, t: 2 }, u2 = { a: 1, l: 2, t: 2 }, fix = [r, u, r, u, u2, r, u, u2];
      out.push(...fix); s = run(n, s, fix); three = readThree(3, pick(s));
    }
    return { moves: [...out, ...solveThree(three, 500).map((m) => faceTurn(n, Math.floor(m / 3), (m % 3) + 1))] };
  }

  /* ---------- putting it together ---------- */
  function tidy(n, moves) { // Join turns of the same layer, and drop the ones that cancel out
    const out = [];
    for (const mv of moves) {
      let i = out.length - 1; while (i >= 0 && out[i].a === mv.a && out[i].l !== mv.l) i--;
      if (i >= 0 && out[i].a === mv.a) { const t = (out[i].t + mv.t) % 4; if (t) out[i] = { ...mv, t }; else out.splice(i, 1); } else out.push(mv);
    }
    return out.length < moves.length ? tidy(n, out) : out;
  }
  // Painting a side while holding it the wrong way up is an easy mistake. This tries every way of turning the sides, and if exactly
  // one of them is a real cube, returns it with the sides that were turned. Otherwise it returns null.
  function untwist(n, s) {
    if (n % 2 === 0 || s.some((c) => c == null)) return null;
    const size = n * n, faces = Array.from({ length: 6 }, (_, f) => {
      const ways = [s.slice(f * size, (f + 1) * size)];
      for (let k = 1; k < 4; k++) ways.push(ways[k - 1].map((_, i) => ways[k - 1][(n - 1 - (i % n)) * n + Math.floor(i / n)]));
      return ways.filter((w, k) => ways.findIndex((v) => v.join() === w.join()) === k);
    });
    let found = null;
    const seek = (f, picked) => {
      if (f < 6) return faces[f].every((w, k) => seek(f + 1, [...picked, k]));
      const whole = picked.flatMap((k, i) => faces[i][k]);
      try { const t = readThree(n, whole); if (parity(t.cp) !== parity(t.ep)) return true; } catch { return true; }
      if (found) { found = null; return false; } // more than one answer, so don't guess
      found = { s: whole, turned: picked.flatMap((k, i) => (k ? [i] : [])) }; return true;
    };
    seek(0, []);
    return found?.turned.length ? found : null;
  }
  function solve(n, s) {
    if (s.some((c) => c == null)) throw new CubeError("Some squares still need a colour.");
    const names = ["white", "red", "green", "yellow", "orange", "blue"];
    for (let c = 0; c < 6; c++) { const k = s.filter((x) => x === c).length; if (k !== n * n) throw new CubeError(`There should be ${n * n} ${names[c]} squares, but there are ${k}.`); }
    if (isSolved(n, s)) return [];
    let moves;
    if (n === 2) moves = solveTwo(s);
    else if (n === 3) {
      const t = readThree(3, s);
      if (parity(t.cp) !== parity(t.ep)) throw new CubeError("Two pieces are swapped. Check the corners and edges.");
      moves = solveThree(t).map((m) => faceTurn(3, Math.floor(m / 3), (m % 3) + 1));
    } else moves = solveBig(n, s);
    moves = tidy(n, moves);
    if (!isSolved(n, run(n, s, moves))) throw new CubeError("That cube can't be solved. Check the colours again.");
    return moves;
  }
  function scramble(n) {
    let s = solved(n);
    for (let i = 0; i < 25 * (n - 1); i++) s = turn(n, s, { a: Math.floor(Math.random() * 3), l: [...Array(n).keys()].filter((l) => n !== 3 && n !== 5 || l !== (n - 1) / 2)[Math.floor(Math.random() * (n % 2 ? n - 1 : n))], t: 1 + Math.floor(Math.random() * 3) });
    return s;
  }
  // "R", "U'", "2F2" and a plain-words version
  function name(n, { a, l, t }) {
    const far = l > (n - 1) / 2, depth = far ? n - l : l + 1, face = far ? "RUF"[a] : "LDB"[a];
    const side = { R: "right", L: "left", U: "top", D: "bottom", F: "front", B: "back" }[face], q = far ? t : 4 - t;
    const layer = depth === 1 ? `${side} side` : l === (n - 1) / 2 ? `middle layer, next to the ${side},` : `second layer from the ${side}`;
    return { code: (depth > 1 ? depth : "") + face + ["", "", "2", "'"][q], text: `Turn the ${layer} ${q === 2 ? "halfway round" : q === 1 ? "clockwise" : "anticlockwise"}`, hint: q === 2 ? "" : `As if you were looking straight at the ${side} side` };
  }
  // Solves it as painted, or with sides turned the right way round if that's what was wrong
  function solveAny(n, s) {
    try { return { moves: solve(n, s) }; } catch (x) {
      const fix = x instanceof CubeError && untwist(n, s); if (!fix) throw x;
      return { moves: solve(n, fix.s), ...fix };
    }
  }
  return { geo, turn, run, solved, isSolved, solve, solveAny, untwist, scramble, name, tidy, CubeError };
})();
if (typeof module !== "undefined") module.exports = Cube;
else if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = (e) => { try { self.postMessage(Cube.solveAny(e.data.n, e.data.s)); } catch (x) { self.postMessage({ error: x instanceof Cube.CubeError ? x.message : "Something went wrong while solving. Try again.", raw: String(x.stack) }); } };
}
