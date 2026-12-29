const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { call, newUser, newClass, join, subject } = require("./helpers");
const DEMO = path.join(__dirname, "../prisma/demo");

async function setup() {
  const cr = await newUser("CR"); const { data: { section } } = await newClass(cr);
  const a = await newUser("Asha"), b = await newUser("Bala"); await join(a, section); await join(b, section);
  return { cr, a, b, section, subj: await subject(cr, section, "Database Management Systems") };
}
function send(user, section, fields, file, name) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  if (file) form.append("file", new Blob([file]), name);
  return call("POST", `/sections/${section.id}/prep/documents`, { token: user.token, form });
}
const demo = (user, ctx, name, fields) => send(user, ctx.section, { subjectId: ctx.subj.id, ...fields }, fs.readFileSync(path.join(DEMO, name)), name);
async function ready(user, section, id) {
  for (let i = 0; i < 240; i++) {
    const r = await call("GET", `/sections/${section.id}/prep/documents`, { token: user.token });
    const d = r.data.documents.find((x) => x.id === id);
    if (d.status !== "processing") return d;
    await new Promise((s) => setTimeout(s, 250));
  }
  throw new Error("timed out");
}

test("papers, a scan, notes and a syllabus become an analysis", { timeout: 120000 }, async () => {
  const ctx = await setup(); const { a, b, section, subj } = ctx;
  const files = [["dbms-end-sem-2025.pdf", 2025], ["dbms-end-sem-2024.pdf", 2024], ["dbms-end-sem-2023-scanned.pdf", 2023], ["dbms-end-sem-2022.pdf", 2022], ["dbms-end-sem-2021.docx", 2021]];
  for (const [f, examYear] of files) {
    const r = await demo(a, ctx, f, { kind: "pyq", examYear, examType: "end" });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const d = await ready(a, section, r.data.document.id);
    assert.equal(d.status, "ready"); assert.ok(d.questionCount >= 8, `${f}: ${d.questionCount}`);
    assert.equal(d.usedOcr, f.includes("scanned"));
  }
  for (const [f, kind] of [["dbms-class-notes.pdf", "notes"], ["dbms-syllabus.pdf", "syllabus"]]) {
    const r = await demo(a, ctx, f, { kind }); await ready(a, section, r.data.document.id);
  }
  const an = await call("GET", `/sections/${section.id}/prep/subjects/${subj.id}/analysis`, { token: b.token });
  assert.equal(an.status, 200); assert.equal(an.data.papers.length, 5);
  const norm = an.data.topics.find((t) => /normalization/i.test(t.title));
  assert.equal(norm.likelihood, "high"); assert.equal(norm.unit, "Unit III"); assert.equal(norm.readFrom[0].page, 3);
  assert.ok(an.data.backtest.covered > an.data.backtest.random);

  const ids = norm.questions.map((q) => q.id);
  await call("PUT", `/sections/${section.id}/prep/prepared`, { token: b.token, body: { questionIds: ids, prepared: true } });
  const isDone = async (u) => (await call("GET", `/sections/${section.id}/prep/subjects/${subj.id}/analysis`, { token: u.token })).data.topics.find((t) => t.id === norm.id).prepared;
  assert.equal(await isDone(b), true); assert.equal(await isDone(a), false, "progress is personal");

  const dup = await demo(b, ctx, "dbms-end-sem-2025.pdf", { kind: "pyq", examYear: 2025 });
  assert.equal(dup.status, 409);
});

test("private files stay private, even from the class rep", async () => {
  const ctx = await setup(); const { cr, a, b, section, subj } = ctx;
  const up = await demo(a, ctx, "dbms-end-sem-2022.pdf", { kind: "pyq", examYear: 2022, visibility: "private" });
  const id = up.data.document.id; await ready(a, section, id);
  for (const u of [b, cr]) {
    assert.equal((await call("GET", `/sections/${section.id}/prep/documents`, { token: u.token })).data.documents.length, 0);
    for (const [m, p] of [["GET", "/file"], ["GET", "/questions"], ["DELETE", ""]]) {
      assert.equal((await call(m, `/sections/${section.id}/prep/documents/${id}${p}`, { token: u.token })).status, 404);
    }
    assert.equal((await call("GET", `/sections/${section.id}/prep/subjects/${subj.id}/analysis`, { token: u.token })).data.topics.length, 0);
  }
  const outsider = await newUser();
  assert.equal((await call("GET", `/sections/${section.id}/prep/documents`, { token: outsider.token })).status, 403);
  const dl = await call("GET", `/sections/${section.id}/prep/documents/${id}/file`, { token: a.token, raw: true });
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), fs.readFileSync(path.join(DEMO, "dbms-end-sem-2022.pdf")));
});

test("only the uploader or a rep can edit a shared paper", async () => {
  const ctx = await setup(); const { cr, a, b, section } = ctx;
  const id = (await demo(a, ctx, "dbms-end-sem-2024.pdf", { kind: "pyq", examYear: 2024 })).data.document.id; await ready(a, section, id);
  const url = `/sections/${section.id}/prep/documents/${id}/questions`;
  const q = (await call("GET", url, { token: b.token })).data.questions[0];
  const body = { text: "Explain ACID properties in depth", marks: 9 };
  assert.equal((await call("PATCH", `${url}/${q.id}`, { token: b.token, body })).status, 403);
  assert.equal((await call("PATCH", `${url}/${q.id}`, { token: cr.token, body })).status, 200);
  assert.equal((await call("GET", url, { token: a.token })).data.questions[0].marks, 9);
});

test("bad uploads get a clear answer", async () => {
  const ctx = await setup(); const { a, section, subj } = ctx;
  const base = { subjectId: subj.id, kind: "notes" };
  assert.equal((await send(a, section, base, Buffer.from("MZ\x90\0 not a pdf"), "virus.pdf")).status, 415);
  assert.equal((await send(a, section, { ...base, kind: "pyq" }, Buffer.from("Q1. Explain x"), "p.txt")).status, 400, "year is required");
  assert.equal((await send(a, section, { ...base, subjectId: "nope" }, Buffer.from("hello"), "p.txt")).status, 400);
  assert.equal((await send(a, section, base, Buffer.alloc(26 * 1024 * 1024, 65), "big.txt")).status, 413);
  const broken = await send(a, section, base, Buffer.from("%PDF-1.4\nthis is broken"), "broken.pdf");
  const d = await ready(a, section, broken.data.document.id);
  assert.equal(d.status, "failed"); assert.match(d.statusNote, /could not be opened|couldn't be read/);
});

test("imported students get one-time passwords and must change them", async () => {
  const { cr, section } = await setup();
  const email = `imp_${Date.now()}@example.com`;
  const imp = await call("POST", `/sections/${section.id}/bulk-import`, { token: cr.token, body: { members: [{ name: "New Kid", email, rollNumber: 7 }] } });
  const pw = imp.data.details.created[0].temporaryPassword; assert.match(pw, /^[a-z]+-[a-z]+-\d{5}$/);
  const login = await call("POST", "/auth/login", { body: { email, password: pw } });
  const t = login.data.token;
  assert.equal((await call("GET", `/sections/${section.id}`, { token: t })).status, 403);
  const ch = await call("POST", "/auth/change-password", { token: t, body: { currentPassword: pw, newPassword: "my-own-secret" } });
  assert.equal(ch.status, 200);
  assert.equal((await call("GET", `/sections/${section.id}`, { token: ch.data.token })).status, 200);
});

async function sorted(user, section, id) {
  for (let i = 0; i < 240; i++) {
    const r = await call("GET", `/sections/${section.id}/prep/combined/${id}`, { token: user.token });
    if (r.data.file.status !== "processing") return r.data.file;
    await new Promise((s) => setTimeout(s, 250));
  }
  throw new Error("timed out");
}

test("one syllabus and one past-paper file sort themselves into subjects", { timeout: 120000 }, async () => {
  const ctx = await setup(); const { cr, a, b, section, subj } = ctx;
  const os = await subject(cr, section, "Operating Systems"), cn = await subject(cr, section, "Computer Networks");
  const base = `/sections/${section.id}/prep`;

  const s1 = await demo(cr, ctx, "combined-syllabus-sem-5-6.pdf", { kind: "syllabus", subjectId: "auto" });
  assert.equal(s1.status, 201, JSON.stringify(s1.data));
  const syl = await sorted(cr, section, s1.data.combined.id);
  assert.equal(syl.status, "review"); assert.equal(syl.parts.length, 6);
  assert.equal((await call("GET", `${base}/combined/${syl.id}`, { token: a.token })).status, 404, "only the uploader sees it before it is saved");
  assert.equal((await call("GET", `${base}/documents`, { token: cr.token })).data.documents.length, 0, "nothing is saved before confirming");
  const ml = syl.parts.find((p) => p.title === "Machine Learning"); assert.equal(ml.subjectId, null);
  const pick = syl.parts.filter((p) => p.subjectId).map((p) => ({ id: p.id, subjectId: p.subjectId }));
  assert.equal(pick.length, 3);
  const ok = await call("POST", `${base}/combined/${syl.id}/confirm`, { token: cr.token, body: { parts: [...pick, { id: ml.id, newSubject: "Machine Learning" }] } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data)); assert.equal(ok.data.saved.length, 4);

  const s2 = await demo(a, ctx, "combined-past-papers.pdf", { kind: "pyq", subjectId: "auto" });
  const pq = await sorted(a, section, s2.data.combined.id);
  assert.deepEqual(pq.parts.map((p) => [p.subjectId, p.examYear, p.examType, p.count]), [[subj.id, 2024, "end", 4], [os.id, 2023, "mid", 2], [cn.id, 2023, "end", 4], [os.id, 2023, "end", 3], [null, 2024, "end", 2]]);
  assert.equal(pq.parts[3].sure, false, "no subject was printed on that one");
  const nope = await call("POST", `${base}/combined/${pq.id}/confirm`, { token: a.token, body: { parts: [{ id: pq.parts[4].id, newSubject: "Cloud Computing", examYear: 2024 }] } });
  assert.equal(nope.status, 403, "students can't add subjects");
  const parts = pq.parts.filter((p) => p.subjectId).map((p) => ({ id: p.id, subjectId: p.subjectId, examYear: p.examYear, examType: p.examType }));
  assert.equal((await call("POST", `${base}/combined/${pq.id}/confirm`, { token: a.token, body: { parts } })).status, 201);

  const docs = (await call("GET", `${base}/documents`, { token: b.token })).data.documents;
  const osDocs = docs.filter((d) => d.subjectId === os.id);
  assert.deepEqual(osDocs.map((d) => d.kind).sort(), ["pyq", "pyq", "syllabus"]);
  assert.equal(osDocs.find((d) => d.kind === "pyq").pageCount, 1, "only that paper's page is kept");
  const file = await call("GET", `${base}/documents/${osDocs[0].id}/file`, { token: b.token, raw: true });
  assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  assert.equal((await call("PATCH", `${base}/documents/${osDocs[0].id}`, { token: a.token, body: { subjectId: "nope" } })).status, 400);

  // Machine Learning has a syllabus but no past papers: it still gets topics and a plan
  const mlId = ok.data.saved.find((x) => /Machine/.test(x.title)).subjectId;
  const an = (await call("GET", `${base}/subjects/${mlId}/analysis`, { token: b.token })).data;
  assert.equal(an.basis, "syllabus"); assert.ok(an.otherTopics.length >= 12);
  const date = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  assert.equal((await call("PUT", `${base}/plan/exams/${mlId}`, { token: b.token, body: { date } })).status, 200);
  assert.equal((await call("PUT", `${base}/plan/settings`, { token: b.token, body: { minutesPerDay: 90 } })).status, 200);
  const get = async (u) => (await call("GET", `${base}/plan`, { token: u.token })).data;
  const p1 = await get(b); const first = p1.days[0].items[0];
  assert.equal(p1.minutesPerDay, 90); assert.equal(first.subject, "Machine Learning");
  await call("PUT", `${base}/prepared`, { token: b.token, body: { subjectId: mlId, topicKeys: [first.id], prepared: true } });
  const p2 = await get(b);
  assert.equal(p2.doneToday[0].id, first.id); assert.ok(!p2.days.flatMap((d) => d.items).some((x) => x.id === first.id));
  assert.equal((await get(a)).subjects.length, 0, "plans are personal");
});

test("AI outline cites real pages, is cached, and never sends private files", { skip: !process.env.TEST_AI }, async () => {
  const ctx = await setup(); const { a, b, section, subj } = ctx;
  for (const [f, x] of [["dbms-end-sem-2024.pdf", { kind: "pyq", examYear: 2024 }], ["dbms-class-notes.pdf", { kind: "notes", visibility: "private" }]]) {
    await ready(a, section, (await demo(a, ctx, f, x)).data.document.id);
  }
  const an = await call("GET", `/sections/${section.id}/prep/subjects/${subj.id}/analysis`, { token: a.token });
  const topic = an.data.topics.find((t) => /ACID/.test(t.title));
  const g = () => call("POST", `/sections/${section.id}/prep/subjects/${subj.id}/guide`, { token: b.token, body: { topicId: topic.id } });
  const r = await g(); assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.guide.outline[0].source, null, "private notes were not available to cite");
  await g();
  const seen = await (await fetch(process.env.TEST_AI)).json();
  assert.equal(seen.length, 1, "second request came from the cache");
  assert.ok(!seen[0].includes("Atomicity means"), "private notes must not be sent");
});
