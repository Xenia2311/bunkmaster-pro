import { useEffect, useRef } from "react";
import { calm } from "./motion";

const FONT = '"Bricolage Grotesque Variable", sans-serif';

/**
 * Little square dots drift in from the dark, gather into a word and keep twinkling.
 * With several words they let go and form the next one. They dodge the pointer, and a
 * tap scatters them. Always on a black section.
 */
export default function Dots({ words, className = "" }) {
  const ref = useRef(null), key = words.join("|");
  useEffect(() => {
    const cv = ref.current, ctx = cv.getContext("2d"), still = calm(), list = key.split("|");
    let dots = [], shapes = [], raf = 0, W = 0, H = 0, size = 2, at = 0, since = 0, seen = false, alive = true, last = 0;
    const mouse = { x: -999, y: -999 };

    // Where the dots sit for one word
    const shape = (text) => {
      const off = document.createElement("canvas"); off.width = W; off.height = H;
      const o = off.getContext("2d", { willReadFrequently: true }), set = (s) => { o.font = `700 ${s}px ${FONT}`; };
      // On a phone, two words read better on two lines
      const lines = W < 560 && text.length > 5 && text.includes(" ") ? [text.slice(0, text.indexOf(" ")), text.slice(text.indexOf(" ") + 1)] : [text], wide = (s) => { set(s); return Math.max(...lines.map((l) => o.measureText(l).width)); };
      let px = (H * 0.8) / (lines.length === 1 ? 1 : lines.length * 0.86); px *= Math.min(1, (W * 0.86) / wide(px)); set(px);
      o.textAlign = "center"; o.textBaseline = "alphabetic";
      const m = o.measureText(lines.join("")), mid = H / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      lines.forEach((l, i) => o.fillText(l, W / 2, mid + (i - (lines.length - 1) / 2) * px * 0.88));
      const data = o.getImageData(0, 0, W, H).data, gap = Math.max(3.4, px / 27), out = [];
      for (let y = gap / 2; y < H; y += gap) for (let x = gap / 2; x < W; x += gap) if (data[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] > 130) out.push([x + (Math.random() - 0.5) * gap * 0.55, y + (Math.random() - 0.5) * gap * 0.55]);
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      return { points: out, gap };
    };
    const aim = () => {
      const { points } = shapes[at];
      dots.forEach((d, i) => { const p = points[i]; d.tx = p ? p[0] : d.hx; d.ty = p ? p[1] : d.hy; d.home = Boolean(p); d.wait = Math.random() * 0.7; });
      since = performance.now();
    };
    const build = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.round(cv.clientWidth); H = Math.round(cv.clientHeight); if (!W || !H) return;
      cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      shapes = list.map(shape); size = Math.max(1.5, Math.min(3.2, shapes[0].gap * 0.42));
      const most = Math.max(...shapes.map((s) => s.points.length)), strays = Math.round(Math.min(46, W / 22));
      dots = Array.from({ length: most + strays }, () => {
        const hx = Math.random() * W, hy = Math.random() * H;
        return { x: hx, y: hy, hx, hy, vx: 0, vy: 0, s: 0.65 + Math.random() * 0.7, f: Math.random() * 6.28, w: 0.7 + Math.random() * 1.7, k: 0.012 + Math.random() * 0.02, a: 0.15 };
      });
      at = 0; aim();
      if (still) dots.forEach((d) => { d.x = d.tx; d.y = d.ty; d.a = d.home ? 0.85 : 0.2; });
    };
    const draw = (t) => {
      raf = 0; if (!alive || !shapes.length) return;
      const step = Math.min(2.5, (t - last) / 16.7 || 1); last = t;
      const age = (t - since) / 1000;
      if (!still && shapes.length > 1 && age > 5.2) { at = (at + 1) % shapes.length; aim(); }
      ctx.clearRect(0, 0, W, H); ctx.fillStyle = "#f7f7f2";
      for (const d of dots) {
        if (!still) {
          const go = age > d.wait ? d.k : 0, sway = d.home ? 0.7 : 9, s = t / 1000;
          d.vx += (d.tx + Math.cos(s * d.w * 0.6 + d.f) * sway - d.x) * go * step; d.vy += (d.ty + Math.sin(s * d.w * 0.7 + d.f) * sway - d.y) * go * step;
          const dx = d.x - mouse.x, dy = d.y - mouse.y, m = Math.hypot(dx, dy) || 1;
          if (m < 64) { const push = (1 - m / 64) * 2.1 * step; d.vx += (dx / m) * push; d.vy += (dy / m) * push; }
          const drag = 0.84 ** step; d.vx *= drag; d.vy *= drag; d.x += d.vx * step; d.y += d.vy * step;
          const blink = 0.5 + 0.5 * Math.sin(s * d.w * 2 + d.f * 3), near = Math.hypot(d.tx - d.x, d.ty - d.y) < 26;
          d.a += ((d.home ? (near ? 0.5 + blink * 0.5 : 0.35) : 0.08 + blink * 0.3) - d.a) * 0.08 * step;
        }
        const r = size * d.s; ctx.globalAlpha = d.a; ctx.fillRect(d.x - r / 2, d.y - r / 2, r, r);
      }
      if (seen && !still) raf = requestAnimationFrame(draw);
    };
    const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(draw); } };
    const io = new IntersectionObserver(([e]) => { const first = e.isIntersecting && !seen; seen = e.isIntersecting; if (first) { since = performance.now(); wake(); } }, { threshold: 0.12 });
    const where = (e) => { const b = cv.getBoundingClientRect(); mouse.x = e.clientX - b.left; mouse.y = e.clientY - b.top; };
    const leave = () => { mouse.x = -999; mouse.y = -999; };
    const burst = () => { if (still) return; dots.forEach((d) => { const a = Math.random() * 6.28, p = 9 + Math.random() * 24; d.vx += Math.cos(a) * p; d.vy += Math.sin(a) * p; d.wait = 0.25 + Math.random() * 0.4; }); since = performance.now(); };
    let width = 0;
    const size_ = new ResizeObserver(() => { if (cv.clientWidth !== width) { width = cv.clientWidth; build(); wake(); } });
    (document.fonts?.load(`700 80px ${FONT}`) || Promise.resolve()).catch(() => {}).then(() => { if (alive) { size_.observe(cv); io.observe(cv); } });
    cv.addEventListener("pointermove", where); cv.addEventListener("pointerleave", leave); cv.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") leave(); }); cv.addEventListener("click", burst);
    return () => { alive = false; cancelAnimationFrame(raf); io.disconnect(); size_.disconnect(); };
  }, [key]);
  return <canvas ref={ref} className={`dots ${className}`} role="img" aria-label={words.join(", ")} />;
}
