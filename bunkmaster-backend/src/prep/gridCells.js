/**
 * Find the boxes of a ruled table in a cleaned grey page ({ W, H, grey }).
 * Merged boxes (a two-hour lab) simply come out wider, and split boxes (one per
 * batch) come out smaller, so nothing has to be guessed from text positions.
 */

/** How far the page is tilted, in degrees, from how sharply its rows line up */
function tiltOf({ W, H, grey }) {
  const step = 3, dots = [];
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) if (grey[y * W + x] < 128) dots.push(x, y);
  if (dots.length < 400) return 0;
  let best = 0, most = -1;
  const score = (deg) => {
    const t = Math.tan((deg * Math.PI) / 180), rows = new Float64Array(Math.ceil((H * 1.4) / step));
    for (let i = 0; i < dots.length; i += 2) { const r = Math.round((dots[i + 1] - dots[i] * t) / step + rows.length * 0.14); if (r >= 0 && r < rows.length) rows[r]++; }
    let s = 0; for (const v of rows) s += v * v;
    return s;
  };
  for (let d = -5; d <= 5; d += 0.5) { const s = score(d); if (s > most) { most = s; best = d; } }
  for (let d = best - 0.4; d <= best + 0.41; d += 0.1) { const s = score(d); if (s > most) { most = s; best = d; } }
  return Math.abs(best) < 0.15 ? 0 : best;
}
function rotated({ W, H, grey }, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), out = new Uint8Array(W * H).fill(255), cx = W / 2, cy = H / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x - cx) * c - (y - cy) * s + cx, v = (x - cx) * s + (y - cy) * c + cy, i = u | 0, j = v | 0;
    if (u < 0 || v < 0 || i >= W - 1 || j >= H - 1) continue;
    const fx = u - i, fy = v - j, k = j * W + i;
    out[y * W + x] = (grey[k] * (1 - fx) + grey[k + 1] * fx) * (1 - fy) + (grey[k + W] * (1 - fx) + grey[k + W + 1] * fx) * fy;
  }
  return { W, H, grey: out };
}

/** Ruled lines as a mask. Slightly bent lines still count. */
function linesOf({ W, H, grey }) {
  const dark = new Uint8Array(W * H), mask = new Uint8Array(W * H);
  for (let i = 0; i < dark.length; i++) dark[i] = grey[i] < 170 ? 1 : 0;
  const across = Math.round(W / 24), down = Math.round(W / 46);
  for (let y = 1; y < H - 1; y++) for (let x = 0; x < W;) {
    const on = (q) => dark[y * W + q] || dark[(y - 1) * W + q] || dark[(y + 1) * W + q];
    if (!on(x)) { x++; continue; }
    let e = x; while (e < W && on(e)) e++;
    if (e - x >= across) mask.fill(1, y * W + x, y * W + e);
    x = e;
  }
  for (let x = 1; x < W - 1; x++) for (let y = 0; y < H;) {
    const on = (q) => dark[q * W + x] || dark[q * W + x - 1] || dark[q * W + x + 1];
    if (!on(y)) { y++; continue; }
    let e = y; while (e < H && on(e)) e++;
    // A tall run of ink that is also wide is a letter or a filled box, not a line
    if (e - y >= down) for (let q = y; q < e; q++) mask[q * W + x] = 1;
    y = e;
  }
  return mask;
}

function findCells(page) {
  const { W, H } = page, mask = linesOf(page);
  const w = W >> 1, h = H >> 1, seen = new Uint8Array(w * h), cells = [], stack = new Int32Array(w * h);
  const wall = (x, y) => { const k = 2 * y * W + 2 * x; return mask[k] || mask[k + 1] || mask[k + W] || mask[k + W + 1]; };
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || wall(s % w, (s / w) | 0)) continue;
    let n = 0, top = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const k = stack[--top], x = k % w, y = (k / w) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (a < 0 || b < 0 || a >= w || b >= h) continue;
        const q = b * w + a;
        if (!seen[q] && !wall(a, b)) { seen[q] = 1; stack[top++] = q; }
      }
    }
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    if (cw * 2 < W / 45 || ch * 2 < W / 150 || n < cw * ch * 0.6 || (cw > w * 0.9 && ch > h * 0.5)) continue;
    cells.push({ x0: x0 * 2, y0: y0 * 2, x1: x1 * 2 + 1, y1: y1 * 2 + 1 });
  }
  // The sheet of paper around the table isn't one of its boxes
  const holds = (a, b) => a !== b && a.x0 <= b.x0 + 4 && a.x1 >= b.x1 - 4 && a.y0 <= b.y0 + 4 && a.y1 >= b.y1 - 4;
  return { cells: cells.filter((a) => cells.filter((b) => holds(a, b)).length < 3), mask };
}
/** The page with its ruled lines removed, for reading the words */
function withoutLines({ W, H, grey }, mask) {
  const out = grey.slice();
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    if (mask[k] || mask[k - 1] || mask[k + 1] || mask[k - W] || mask[k + W]) out[k] = 255;
  }
  return { W, H, grey: out };
}
/**
 * The separate bits of print in an area: subject in the middle, room and teacher in the
 * corners. Cuts along empty columns first, then empty rows, until nothing splits.
 */
function piecesOf({ W, H, grey }, mask, area, wide = 24) {
  const ink = (x, y) => { const k = y * W + x; return grey[k] < 200 && !mask[k] && !mask[k - 1] && !mask[k + 1] && !mask[k - W] && !mask[k + W]; };
  const out = [];
  const cut = (x0, y0, x1, y1, depth) => {
    const cols = new Uint16Array(x1 - x0), rows = new Uint16Array(y1 - y0);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ink(x, y)) { cols[x - x0]++; rows[y - y0]++; }
    const runs = (line, gap) => { const r = []; let from = -1, last = -1; line.forEach((n, i) => { if (!n) return; if (from >= 0 && i - last > gap) { r.push([from, last]); from = i; } if (from < 0) from = i; last = i; }); if (from >= 0) r.push([from, last]); return r; };
    const across = runs(cols, wide), down = runs(rows, 1);
    if (!across.length) return;
    if (depth < 8 && across.length > 1) { for (const [a, b] of across) cut(x0 + a, y0, x0 + b + 1, y1, depth + 1); return; }
    if (depth < 8 && down.length > 1) {
      // The dot of an "i" isn't a line of its own
      const lines = []; for (const r of down) { const p = lines[lines.length - 1]; if (p && (r[0] - p[1] <= 2 || Math.min(r[1] - r[0], p[1] - p[0]) < 5)) p[1] = r[1]; else lines.push([...r]); }
      if (lines.length > 1) { for (const [a, b] of lines) cut(x0, y0 + a, x1, y0 + b + 1, depth + 1); return; }
    }
    const box = { x0: x0 + across[0][0], x1: x0 + across[0][1] + 1, y0: y0 + down[0][0], y1: y0 + down[down.length - 1][1] + 1 };
    if (box.y1 - box.y0 >= 6 && box.x1 - box.x0 >= 3) out.push(box);
  };
  cut(Math.max(2, Math.round(area.x0)), Math.max(2, Math.round(area.y0)), Math.min(W - 2, Math.round(area.x1)), Math.min(H - 2, Math.round(area.y1)), 0);
  return out;
}

/** One bit of print from the untouched picture: no neighbours, no ruled line, full contrast */
function snippet({ W, grey }, b, area, times) {
  const x0 = Math.max(area.x0 + 1, b.x0 - 4), x1 = Math.min(area.x1 - 1, b.x1 + 4), y0 = Math.max(area.y0 + 1, b.y0 - 2), y1 = Math.min(area.y1, b.y1 + 2), w = x1 - x0, h = y1 - y0, cut = new Uint8Array(w * h);
  let low = 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = grey[(y0 + y) * W + x0 + x]; cut[y * w + x] = v; if (v < low) low = v; }
  const top = Math.max(low + 40, 245);
  for (let i = 0; i < cut.length; i++) cut[i] = Math.max(0, Math.min(255, ((cut[i] - low) * 255) / (top - low)));
  // Rows at the edge that are dark all the way along are the box's own border
  const line = (y) => { let n = 0; for (let x = 0; x < w; x++) if (cut[y * w + x] < 215) n++; return n > w * 0.88; };
  for (const [from, step] of [[h - 1, -1], [0, 1]]) for (let y = from, k = 0; k < 4; y += step, k++) if (line(y)) for (let q = from; q !== y + step; q += step) cut.fill(255, q * w, q * w + w);
  return enlarged({ W: w, grey: cut }, { x0: -2, y0: -1, x1: w + 1, y1: h }, times);
}

/** One box on its own, enlarged with a clean margin: small print reads far better this way */
function enlarged({ W, grey }, b, times) {
  const x0 = b.x0 + 2, y0 = b.y0 + 1, w = b.x1 - b.x0 - 3, h = b.y1 - b.y0 - 1, pad = 16, OW = Math.round(w * times) + pad * 2, OH = Math.round(h * times) + pad * 2, out = new Uint8Array(OW * OH).fill(255);
  for (let y = 0; y < Math.round(h * times); y++) for (let x = 0; x < Math.round(w * times); x++) {
    const u = Math.min(w - 1.001, x / times), v = Math.min(h - 1.001, y / times), i = u | 0, j = v | 0, fx = u - i, fy = v - j, k = (y0 + j) * W + x0 + i;
    out[(y + pad) * OW + x + pad] = (grey[k] * (1 - fx) + grey[k + 1] * fx) * (1 - fy) + (grey[k + W] * (1 - fx) + grey[k + W + 1] * fx) * fy;
  }
  return { W: OW, H: OH, grey: out };
}
module.exports = { snippet, piecesOf, enlarged, tiltOf, rotated, findCells, withoutLines };
