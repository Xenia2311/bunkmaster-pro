/**
 * Prepare a phone photo or scan for reading: grey it, even out shadows and
 * page curl by comparing every pixel with its surroundings, then boost contrast.
 *
 * Works on one byte per pixel and hands over plain grey images (PGM), because
 * small servers have 512 MB for everything.
 */
const { createCanvas } = require("@napi-rs/canvas");
const WIDTH = Number(process.env.SCAN_WIDTH || 1700);
const sizeFor = (w) => Math.round(Math.min(WIDTH, Math.max(900, w * 2)));

/** Read a canvas as grey, a strip at a time, then let go of it */
function greyOf(canvas) {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext("2d"), grey = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 128) {
    const p = ctx.getImageData(0, y, W, Math.min(128, H - y)).data;
    for (let i = 0, j = y * W; i < p.length; i += 4, j++) grey[j] = (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10;
  }
  canvas.width = 1; canvas.height = 1;
  return { W, H, grey };
}
function fromPicture(img, width) {
  const W = width || sizeFor(img.width), H = Math.round((img.height * W) / img.width), canvas = createCanvas(W, H), ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); ctx.drawImage(img, 0, 0, W, H);
  if (img.getContext) { img.width = 1; img.height = 1; }
  return greyOf(canvas);
}

function cleanScan({ W, H, grey }) {
  // Sums sliding down and across the page, so the whole page is never copied
  const r = Math.round(W / 40), column = new Uint32Array(W), out = new Uint8Array(W * H);
  let y0 = 0, y1 = 0;
  for (let y = 0; y < H; y++) {
    const from = Math.max(0, y - r), to = Math.min(H, y + r + 1);
    while (y1 < to) { for (let x = 0; x < W; x++) column[x] += grey[y1 * W + x]; y1++; }
    while (y0 < from) { for (let x = 0; x < W; x++) column[x] -= grey[y0 * W + x]; y0++; }
    let sum = 0, a = 0, b = 0;
    for (let x = 0; x < W; x++) {
      const left = Math.max(0, x - r), right = Math.min(W, x + r + 1);
      while (b < right) sum += column[b++];
      while (a < left) sum -= column[a++];
      const v = (grey[y * W + x] * (right - left) * (to - from)) / Math.max(1, sum);
      out[y * W + x] = v > 0.86 ? 255 : v < 0.6 ? 0 : Math.round(((v - 0.6) / 0.26) * 255);
    }
  }
  return { W, H, grey: out };
}

/** The top of the page with ruled table lines rubbed out, so header tables can be read */
function headerWithoutLines(clean, share = 0.45) {
  const W = clean.W, H = Math.round(clean.H * share), p = clean.grey.slice(0, W * H);
  const rub = new Uint8Array(W * H), across = Math.round(W / 38), down = Math.round(W / 30);
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
    if (p[y * W + x] >= 140) { x++; continue; }
    let e = x; while (e < W && p[y * W + e] < 140) e++;
    if (e - x >= across) rub.fill(1, y * W + x, y * W + e);
    x = e;
  }
  for (let x = 0; x < W; x++) for (let y = 0; y < H;) {
    if (p[y * W + x] >= 140) { y++; continue; }
    let e = y; while (e < H && p[e * W + x] < 140) e++;
    if (e - y >= down) for (let q = y; q < e; q++) rub[q * W + x] = 1;
    y = e;
  }
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const j = y * W + x;
    if (rub[j] || rub[j - 1] || rub[j + 1] || rub[j - W] || rub[j + W]) p[j] = 255;
  }
  return { W, H, grey: p };
}
const toImage = ({ W, H, grey }) => Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), grey]);
module.exports = { fromPicture, cleanScan, headerWithoutLines, toImage };
