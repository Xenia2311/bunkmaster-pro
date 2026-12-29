import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import "./motion.css";

/** People who ask their device for less motion get the finished state straight away */
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useInView(margin = "0px 0px -12% 0px") {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !ref.current) return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setSeen(true); }, { rootMargin: margin });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen, margin]);
  return [ref, seen];
}

const plain = (c) => (Array.isArray(c) ? c.map(plain).join("") : c === null || c === undefined || typeof c === "boolean" ? "" : String(c));

/** A heading whose words slide up into place, one after another, when it scrolls into view */
export function Words({ as: Tag = "h1", children, className = "", delay = 0, ...rest }) {
  const [ref, seen] = useInView("0px 0px -6% 0px");
  const words = plain(children).split(/\s+/).filter(Boolean);
  return (
    <Tag ref={ref} className={`words ${seen ? "is-in" : ""} ${className}`} {...rest}>
      {words.map((w, i) => (
        <span key={i}><span className="words__clip"><span className="words__w" style={{ transitionDelay: `${delay + Math.min(i, 12) * 55}ms` }}>{w}</span></span>{i < words.length - 1 ? " " : ""}</span>
      ))}
    </Tag>
  );
}

/** A statement that fills in word by word as you scroll past it */
export function Fill({ as: Tag = "p", children, className = "" }) {
  const ref = useRef(null);
  const words = plain(children).split(/\s+/).filter(Boolean);
  useEffect(() => {
    const el = ref.current, list = [...el.querySelectorAll("span")];
    if (calm()) { list.forEach((s) => s.classList.add("on")); return undefined; }
    let raf = 0;
    const paint = () => {
      raf = 0;
      const r = el.getBoundingClientRect(), vh = window.innerHeight;
      const atEnd = window.scrollY + vh >= document.documentElement.scrollHeight - 4;
      const p = atEnd ? 1 : (vh * 0.92 - r.top) / (vh * 0.42 + r.height);
      list.forEach((s, i) => s.classList.toggle("on", p > (i + 0.5) / list.length));
    };
    const ask = () => { raf = raf || requestAnimationFrame(paint); };
    paint();
    window.addEventListener("scroll", ask, { passive: true }); window.addEventListener("resize", ask);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); };
  }, [words.join(" ")]);
  return <Tag ref={ref} className={`fill ${className}`}>{words.map((w, i) => <span key={`${i}${w}`}>{w}{" "}</span>)}</Tag>;
}

/** Pen marks, the kind a teacher leaves on an answer sheet. They draw themselves when seen. */
const MARKS = {
  underline: ["0 0 200 36", "M4 20 C62 8 132 5 196 9 C148 13 98 19 68 30"],
  circle: ["0 0 240 120", "M158 9 C66 -2 8 26 9 64 C11 106 86 117 150 109 C212 101 236 70 226 42 C214 13 148 3 92 15"],
  tick: ["0 0 60 52", "M5 28 C12 33 18 40 22 47 C30 29 42 14 56 5"],
  cross: ["0 0 52 52", "M7 8 C18 18 32 33 45 45 M44 6 C32 18 19 32 7 46"],
  scribble: ["0 0 164 62", "M4 42 C30 4 60 4 56 34 C52 60 28 52 40 30 C56 2 96 4 92 34 C88 60 64 52 76 30 C92 2 130 6 158 26"],
  arrow: ["0 0 108 66", "M6 9 C42 3 80 18 92 56 M73 45 C80 50 87 54 93 58 C95 50 98 43 102 36"],
  aplus: ["0 0 96 66", "M6 60 C16 40 26 20 32 5 C39 22 45 42 51 59 M15 41 C26 38 36 37 46 37 M76 17 C76 27 75 37 74 47 M60 33 C70 31 81 31 91 32"],
  bracket: ["0 0 30 120", "M25 5 C12 7 12 20 14 38 C15 50 13 58 4 61 C14 64 16 72 14 86 C12 104 14 114 26 115"],
};
export function Pen({ mark, color = "red", className = "", width = 5, delay = 0 }) {
  const [ref, seen] = useInView("0px 0px -8% 0px");
  const [box, d] = MARKS[mark];
  const stretch = mark === "circle" || mark === "underline" ? "none" : undefined; // hug whatever they surround
  return (
    <svg ref={ref} viewBox={box} key={mark} className={`pen pen--${mark} pen--${color} ${seen ? "is-in" : ""} ${className}`} preserveAspectRatio={stretch} aria-hidden="true" focusable="false">
      {d.split(" M").map((p, i) => <path key={i} d={i ? `M${p}` : p} pathLength="1" strokeWidth={width} style={{ transitionDelay: `${delay + i * 260}ms` }} />)}
    </svg>
  );
}

/** A page's main heading, with a pen mark of its own */
export function Title({ children, mark = "underline", color = "yellow", className = "", ...rest }) {
  return (
    <div className="title">
      <Words className={className} {...rest}>{children}</Words>
      <Pen mark={mark} color={color} width={mark === "underline" ? 7 : 6} delay={450} className="title__mark" />
    </div>
  );
}

/** Numbers count up the first time they are seen */
export function Count({ value, decimals = 0 }) {
  const [ref, seen] = useInView();
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    if (!seen) return undefined;
    if (calm()) { setShown(value); return undefined; }
    const from = last.current, t0 = performance.now();
    let raf;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 900), v = from + (value - from) * (1 - (1 - p) ** 4);
      last.current = v; setShown(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, seen]);
  return <span ref={ref}><span aria-hidden="true">{shown.toFixed(decimals)}</span><span className="sr-only">{value.toFixed(decimals)}</span></span>;
}

/** Loose dots that gather into a word as it scrolls into view, and scatter from the pointer */
export function Dots({ text }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current, ctx = cv.getContext("2d"), still = calm();
    let dots = [], raf = 0, W = 0, H = 0, visible = false, alive = true;
    const mouse = { x: -999, y: -999 };
    const build = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth; H = cv.clientHeight; if (!W) return;
      cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const off = document.createElement("canvas"); off.width = W; off.height = H;
      const o = off.getContext("2d", { willReadFrequently: true });
      let size = H * 0.86; o.font = `800 ${size}px "Bricolage Grotesque Variable", sans-serif`;
      size *= Math.min(1, (W * 0.92) / o.measureText(text).width);
      o.font = `800 ${size}px "Bricolage Grotesque Variable", sans-serif`; o.textAlign = "center"; o.textBaseline = "middle"; o.fillText(text, W / 2, H / 2 + size * 0.04);
      const px = o.getImageData(0, 0, W, H).data, gap = Math.max(5, Math.round(W / 170));
      dots = [];
      for (let y = 0; y < H; y += gap) for (let x = 0; x < W; x += gap) if (px[(y * W + x) * 4 + 3] > 120) {
        const a = Math.random() * 6.28, far = 0.3 + Math.random() * 0.9;
        dots.push({ x: x + (Math.random() - 0.5) * gap * 0.7, y: y + (Math.random() - 0.5) * gap * 0.7, sx: W / 2 + Math.cos(a) * W * far, sy: H / 2 + Math.sin(a) * H * far * 1.3, r: 0.8 + Math.random() * 1.1, ox: 0, oy: 0, d: Math.random() * 0.35, hot: Math.random() < 0.14 });
      }
    };
    const draw = () => {
      raf = 0; if (!alive) return;
      const b = cv.getBoundingClientRect(), vh = window.innerHeight;
      const p = still ? 1 : Math.max(0, Math.min(1, (vh - b.top) / (vh * 0.55 + b.height * 0.5)));
      ctx.clearRect(0, 0, W, H);
      for (const q of dots) {
        const t = Math.max(0, Math.min(1, (p * 1.35 - q.d) / 1)), e = t * t * (3 - 2 * t);
        let x = q.sx + (q.x - q.sx) * e, y = q.sy + (q.y - q.sy) * e;
        const dx = x - mouse.x, dy = y - mouse.y, m = dx * dx + dy * dy, push = m < 4900 ? (1 - Math.sqrt(m) / 70) * 26 : 0, l = Math.sqrt(m) || 1;
        q.ox += ((dx / l) * push - q.ox) * 0.16; q.oy += ((dy / l) * push - q.oy) * 0.16;
        x += q.ox; y += q.oy;
        ctx.fillStyle = q.hot ? "#ff6a4d" : "#f7f7f2"; ctx.globalAlpha = 0.25 + 0.75 * e;
        ctx.beginPath(); ctx.arc(x, y, q.r, 0, 6.3); ctx.fill();
      }
      if (visible && !still) raf = requestAnimationFrame(draw);
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) raf = requestAnimationFrame(draw); });
    const move = (e) => { const b = cv.getBoundingClientRect(); mouse.x = e.clientX - b.left; mouse.y = e.clientY - b.top; };
    const leave = () => { mouse.x = -999; };
    const again = () => { build(); if (!raf) raf = requestAnimationFrame(draw); };
    (document.fonts?.load('800 80px "Bricolage Grotesque Variable"') || Promise.resolve()).catch(() => {}).then(() => { if (alive) { again(); io.observe(cv); } });
    cv.addEventListener("pointermove", move); cv.addEventListener("pointerleave", leave); window.addEventListener("resize", again);
    return () => { alive = false; cancelAnimationFrame(raf); io.disconnect(); window.removeEventListener("resize", again); };
  }, [text]);
  return <canvas ref={ref} className="dots" role="img" aria-label={text} />;
}

/**
 * Cards and rows lift into place as they appear, on every page. It only plays an
 * animation on top of finished content, so nothing stays hidden if it can't run.
 */
const LIFT = [".surface", ".surface--raised", ".paper-sheet > li", ".prep-subjects > li", ".files li", ".member-card", ".section-list__item", ".plan > li", ".units tr", ".never li", ".page-sub", ".page-head p", ".tabs", ".reading", ".empty", ".lift"].join(",");
export function MotionLayer() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    if (calm() || !Element.prototype.animate) return undefined;
    const known = new WeakSet();
    const lift = (el, i) => el.animate([{ opacity: 0, transform: "translateY(26px) rotate(0.35deg)" }, { opacity: 1, transform: "none" }], { duration: 560, delay: Math.min(i, 8) * 45, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
    const io = new IntersectionObserver((es) => es.filter((e) => e.isIntersecting).forEach((e, i) => { io.unobserve(e.target); lift(e.target, i); }), { rootMargin: "0px 0px -4% 0px" });
    const scan = () => {
      let i = 0;
      for (const el of document.querySelectorAll(LIFT)) {
        if (known.has(el)) continue;
        known.add(el);
        if (el.parentElement.closest(LIFT) && !el.matches("li,tr")) continue; // the parent already moves
        if (el.getBoundingClientRect().top < window.innerHeight) lift(el, i++); else io.observe(el);
      }
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.getElementById("root"), { childList: true, subtree: true });
    return () => { mo.disconnect(); io.disconnect(); };
  }, []);
  return null;
}

