/**
 * Fix single letters that scans confuse ("Bayeslan" → "Bayesian"), using only
 * words the same file or the subject's own material spells properly.
 * A word is changed when it appears once, and swapping one look-alike letter
 * gives a word seen at least three times.
 */
const ALIKE = ["ilt1fj", "ceo", "nhu", "gqy", "bh", "as"];
const swaps = new Map();
for (const g of ALIKE) for (const c of g) swaps.set(c, [...new Set([...(swaps.get(c) || []), ...g.replace(c, "")])]);
const WORD = /[A-Za-z]{6,}/g;

function mendWords(pages, extraText = "") {
  const seen = new Map();
  const count = (t) => { for (const w of t.match(WORD) || []) { const k = w.toLowerCase(); seen.set(k, (seen.get(k) || 0) + 1); } };
  pages.forEach((p) => count(p.text)); count(extraText);
  const fix = (word) => {
    const w = word.toLowerCase();
    if ((seen.get(w) || 0) > 1) return word;
    let best = null, most = 2;
    for (let i = 0; i < w.length; i++) for (const c of swaps.get(w[i]) || []) {
      const t = w.slice(0, i) + c + w.slice(i + 1), n = seen.get(t) || 0;
      if (n > most) { most = n; best = { i, c }; }
    }
    if (!best) return word;
    const upper = word[best.i] !== word[best.i].toLowerCase() && (best.i === 0 || word === word.toUpperCase());
    return word.slice(0, best.i) + (upper ? best.c.toUpperCase() : best.c) + word.slice(best.i + 1);
  };
  return pages.map((p) => (p.ocr ? { ...p, text: p.text.replace(WORD, fix) } : p));
}
module.exports = { mendWords };
