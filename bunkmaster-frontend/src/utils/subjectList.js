/**
 * Reads a pasted list of subjects and teachers, one per line, in whatever order people
 * write them: "DBMS - Database Management Systems - Prof. Anita Bhosle (AB)".
 * Lines like "AB - Prof. Anita Bhosle" fill in the teacher wherever AB is mentioned.
 */
const TITLE = /^(?:prof|dr|mr|mrs|ms|miss|er)\b\.?/i;
const isCode = (t) => /^[A-Z][A-Za-z0-9&+]{0,6}$/.test(t) && (t.match(/[A-Z]/g) || []).length >= Math.ceil(t.replace(/\d/g, "").length / 2);

export function readSubjectList(text) {
  const rows = [], teachers = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:\(?\d{1,2}[.)]\s*|[•*▪-]\s+)/, "");
    if (!line) continue;
    const codes = [];
    const parts = line.replace(/[([]([^)\]]{1,40})[)\]]/g, (all, inside) => {
      if (isCode(inside.trim())) { codes.push(inside.trim()); return " "; }
      return TITLE.test(inside.trim()) ? ` | ${inside} ` : all;
    }).split(/\t|\s*[|;:]\s*|\s+[-–—=]+\s+|\s*[–—]\s*|,\s+|\s{3,}/).map((p) => p.trim()).filter(Boolean);
    let short = "", name = "", teacher = "", initials = "";
    for (const p of parts) {
      if (TITLE.test(p)) teacher = teacher || p;
      else if (isCode(p) && p.length <= 6 && !name && !short && parts.length + codes.length > 1) short = p;
      else if (isCode(p) && p.length <= 4 && (name || short)) initials = initials || p;
      else if (!name) name = p;
      else teacher = teacher || p;
    }
    // Brackets right after the subject hold its short form, after a teacher their initials
    for (const c of codes) {
      const before = line.slice(0, line.indexOf(c)), afterTeacher = teacher && before.includes(teacher);
      if (afterTeacher || (short && !initials)) initials = initials || c; else if (!short) short = c;
    }
    if (!name && teacher) { teachers.set((short || initials).toUpperCase(), teacher); continue; }
    rows.push({ name: name || short, shortName: name && short !== name ? short : "", teacher, teacherInitials: initials });
  }
  for (const r of rows) if (!r.teacher && teachers.has(r.teacherInitials.toUpperCase())) r.teacher = teachers.get(r.teacherInitials.toUpperCase());
  return rows;
}
