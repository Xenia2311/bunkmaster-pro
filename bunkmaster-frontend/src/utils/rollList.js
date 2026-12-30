/**
 * Reads who is on a list: "3, 7, 12-15", one per line, or names ("Asha, Dev M").
 * Returns { found: Set of userIds, unknown: [text that matched nobody, or more than one] }
 */
const words = (t) => t.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);

function byName(text, members) {
  const typed = words(text);
  if (!typed.length || typed.join("").length < 2) return [];
  const exact = members.filter((m) => words(m.name).join(" ") === typed.join(" "));
  return exact.length ? exact : members.filter((m) => { const n = words(m.name); return typed.every((t) => n.some((w) => w.startsWith(t))); });
}

export function readRollList(text, members) {
  const found = new Set(), unknown = [];
  const byRoll = (n) => { const m = members.filter((x) => x.rollNumber === n); m.forEach((x) => found.add(x.userId)); return m.length > 0; };
  const clean = text.replace(/\b(?:roll\s*)?(?:nos?|numbers?)\b\.?:?/gi, " ").replace(/\broll\b/gi, " ").replace(/#/g, " ");
  for (const chunk of clean.split(/[,;\n&]|\band\b/i)) {
    const part = chunk.trim().replace(/[.\s]+$/, "");
    if (!part) continue;
    if (!/\p{L}/u.test(part.replace(/\bto\b/gi, ""))) {
      const ranges = part.replace(/(\d+)\s*(?:-|–|—|\bto\b)\s*(\d+)/gi, (all, a, b) => {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        if (hi - lo > 300) { unknown.push(all); return " "; }
        let any = false;
        for (let n = lo; n <= hi; n++) if (byRoll(n)) any = true; else unknown.push(String(n));
        return any ? " " : " ";
      });
      for (const n of ranges.match(/\d+/g) || []) if (!byRoll(Number(n))) unknown.push(n);
      continue;
    }
    const people = byName(part, members);
    if (people.length === 1) found.add(people[0].userId);
    else if (people.length > 1) unknown.push(`${part} (${people.length} people match)`);
    else unknown.push(part);
  }
  return { found, unknown: [...new Set(unknown)] };
}
