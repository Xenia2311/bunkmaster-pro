// Needs the server started with BREVO_BASE_URL pointing at TEST_MAIL for the email test
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const { call, newUser, newClass } = require("./helpers");
const iso = (d) => d.toISOString().slice(0, 10);
const day = (dow, back = 1) => { const d = new Date(Date.now() + 5.5 * 3600000); do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() !== dow || --back > 0); return iso(d); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const cr = await newUser("Class Rep"), a = await newUser("Asha Two"), b = await newUser("Bina Three");
  const { data } = await newClass(cr); const s = data.section, base = `/sections/${s.id}`;
  for (const [u, batchNumber] of [[a, 1], [b, 2]]) await call("POST", "/sections/join", { token: u.token, body: { joinCode: s.joinCode, batchNumber } });
  await call("PATCH", base, { token: cr.token, body: { semesterStartDate: day(1, 6) } });
  const mk = async (name, x) => (await call("POST", `${base}/subjects`, { token: cr.token, body: { name, ...x } })).data.subject;
  const db = await mk("DBMS", { teacher: "Prof. Anita Bhosle", teacherInitials: "AB" }), os = await mk("OS", { teacher: "Dr. Rohan Kulkarni" }), lab = await mk("DBMS Lab");
  const put = (d, i, body) => call("PUT", `${base}/timetable/${d}/${i}`, { token: cr.token, body });
  await put(0, 0, { subjectId: db.id }); await put(0, 1, { subjectId: os.id });
  await put(0, 5, { labAssignments: [{ batchNumber: 1, subjectId: lab.id, isLabPair: true }, { batchNumber: 2, subjectId: lab.id, isLabPair: true }] });
  return { cr, a, b, base, db, os, lab, mon: day(1) };
}
const today = async (c, u, d = c.mon) => (await call("GET", `${c.base}/attendance/${d}`, { token: u.token })).data.records;

test("a personal target is saved and used", async () => {
  const c = await setup();
  assert.equal((await call("PATCH", `${c.base}/me`, { token: c.a.token, body: { targetPercent: 90 } })).data.targetPercent, 90);
  assert.equal((await call("GET", "/auth/me", { token: c.a.token })).data.memberships[0].targetPercent, 90);
  assert.equal((await call("GET", `${c.base}/attendance/stats`, { token: c.a.token })).data.target, 90);
  assert.equal((await call("GET", `${c.base}/attendance/stats`, { token: c.b.token })).data.target, 75);
  assert.equal((await call("PATCH", `${c.base}/me`, { token: c.a.token, body: { targetPercent: 101 } })).status, 400);
});
test("no college today: classes vanish, early marks don't count, and it can be undone", async () => {
  const c = await setup();
  const recs = await today(c, c.a); assert.equal(recs.length, 3); assert.equal(recs[0].teacher, "Prof. Anita Bhosle");
  await call("PATCH", `${c.base}/attendance/${recs[0].id}`, { token: c.a.token, body: { status: "missed" } });
  assert.equal((await call("POST", `${c.base}/day-changes`, { token: c.a.token, body: { date: c.mon, wholeDay: true } })).status, 403);
  const off = await call("POST", `${c.base}/day-changes`, { token: c.cr.token, body: { date: c.mon, wholeDay: true, reason: "Heavy rain", notify: true } });
  assert.equal(off.data.marksRemoved, 1); assert.equal((await today(c, c.a)).length, 0);
  assert.match((await call("GET", `${c.base}/announcements`, { token: c.a.token })).data.announcements[0].title, /^No college on/);
  assert.equal((await call("DELETE", `${c.base}/day-changes/${c.mon}`, { token: c.cr.token })).status, 200);
  assert.deepEqual((await today(c, c.a)).map((r) => r.status), Array(3).fill("not_yet_occurred"));
});
test("a teacher is away: only the chosen classes go, and a lab can go for one batch", async () => {
  const c = await setup(); await today(c, c.a); await today(c, c.b);
  const info = (await call("GET", `${c.base}/day-changes/${c.mon}`, { token: c.cr.token })).data;
  assert.deepEqual(info.classes.map((x) => [x.subject, x.batchNumber, x.hours]), [["DBMS", null, 1], ["OS", null, 1], ["DBMS Lab", 1, 2], ["DBMS Lab", 2, 2]]);
  const pick = info.classes.filter((x) => x.subject === "DBMS" || x.batchNumber === 1);
  assert.equal((await call("POST", `${c.base}/day-changes`, { token: c.cr.token, body: { date: c.mon, classes: pick } })).data.cancelled, 2);
  assert.deepEqual((await today(c, c.a)).map((r) => r.status), ["cancelled", "not_yet_occurred", "cancelled"]);
  assert.deepEqual((await today(c, c.b)).map((r) => r.status), ["cancelled", "not_yet_occurred", "not_yet_occurred"]);
  assert.equal((await call("POST", `${c.base}/day-changes`, { token: c.cr.token, body: { date: c.mon, classes: pick } })).data.cancelled, 0, "twice does nothing");
});
test("extra lectures: Saturday, online, two a day, one batch, marked by the student", async () => {
  const c = await setup(), sat = day(6);
  const add = (x) => call("POST", `${c.base}/extra-lectures`, { token: c.cr.token, body: { date: sat, subjectId: c.db.id, ...x } });
  assert.equal((await add({ startTime: "10:00", online: true })).status, 201); assert.equal((await add({ startTime: "18:00", batchNumber: 2 })).status, 201);
  assert.equal((await add({ startTime: "25:00" })).status, 400);
  const mine = await today(c, c.a, sat), hers = await today(c, c.b, sat);
  assert.deepEqual(mine.map((r) => [r.extra.startTime, r.extra.online]), [["10:00", true]]); assert.equal(hers.length, 2);
  assert.equal((await call("PATCH", `${c.base}/attendance/${mine[0].id}`, { token: c.a.token, body: { status: "attended" } })).status, 200);
  assert.equal((await call("GET", `${c.base}/attendance/stats`, { token: c.a.token })).data.stats.find((s) => s.name === "DBMS").attended, 1);
  const list = (await call("GET", `${c.base}/extra-lectures`, { token: c.cr.token })).data.extraLectures;
  assert.equal((await call("DELETE", `${c.base}/extra-lectures/${list.find((e) => e.startTime === "10:00").id}`, { token: c.cr.token })).status, 200);
  assert.equal((await today(c, c.b, sat)).length, 1, "the other lecture that day stays");
});
test("the rep's mark is final, but a student can flag it", async () => {
  const c = await setup(), [rec] = await today(c, c.a);
  const info = (await call("GET", `${c.base}/day-changes/${c.mon}`, { token: c.cr.token })).data.classes[0];
  assert.equal((await call("POST", `${c.base}/attendance/${rec.id}/flag`, { token: c.a.token, body: {} })).status, 400, "own marks can just be changed");
  await call("PATCH", `${c.base}/attendance/bulk`, { token: c.cr.token, body: { date: c.mon, entries: [{ userId: c.a.id, subjectId: c.db.id, timetableSlotId: info.timetableSlotId, status: "missed" }] } });
  assert.equal((await call("PATCH", `${c.base}/attendance/${rec.id}`, { token: c.a.token, body: { status: "attended" } })).status, 403);
  assert.equal((await call("POST", `${c.base}/attendance/${rec.id}/flag`, { token: c.b.token, body: {} })).status, 404, "only your own");
  assert.equal((await call("POST", `${c.base}/attendance/${rec.id}/flag`, { token: c.a.token, body: { note: "I was in the front row" } })).status, 201);
  assert.equal((await today(c, c.a))[0].status, "missed");
  assert.equal((await call("GET", `${c.base}/attendance/flags`, { token: c.a.token })).status, 403);
  const [f] = (await call("GET", `${c.base}/attendance/flags`, { token: c.cr.token })).data.flags; assert.equal(f.note, "I was in the front row");
  assert.equal((await call("PATCH", `${c.base}/attendance/flags/${f.id}`, { token: c.cr.token, body: { accept: true } })).status, 200);
  const after = (await today(c, c.a))[0]; assert.equal(after.status, "attended"); assert.equal(after.flag.status, "accepted");
});
test("batches by roll number, remembered for later", async () => {
  const c = await setup(), roll = (u, n) => call("PATCH", `${c.base}/members/${u.id}`, { token: c.cr.token, body: { rollNumber: n } });
  await roll(c.a, 21);
  const put = (ranges) => call("PUT", `${c.base}/batches`, { token: c.cr.token, body: { ranges } });
  assert.equal((await put([{ from: 1, to: 20, batch: 1 }, { from: 20, to: 40, batch: 2 }])).status, 400);
  const r = await put([{ from: 1, to: 20, batch: 1 }, { from: 21, to: 40, batch: 3 }]);
  assert.equal(r.data.moved, 1); assert.equal(r.data.notCovered.length, 2);
  assert.equal((await roll(c.b, 35)).data.batchNumber, 3);
});
test("a pasted subject list adds what's new and fills in blanks", async () => {
  const c = await setup();
  const r = await call("POST", `${c.base}/subjects/bulk`, { token: c.cr.token, body: { subjects: [{ name: "os", shortName: "OS", teacher: "Someone Else" }, { name: "Computer Networks", shortName: "CN", teacher: "Prof. Verma" }] } });
  assert.deepEqual([r.data.added, r.data.updated], [1, 1]); const os = r.data.subjects.find((s) => s.name === "OS"); assert.equal(os.shortName, "OS"); assert.equal(os.teacher, "Dr. Rohan Kulkarni", "never overwritten");
});
test("a timetable PDF is read, checked and saved", { timeout: 60000 }, async () => {
  const c = await setup(), form = new FormData();
  form.append("file", new Blob([fs.readFileSync(path.join(__dirname, "../prisma/demo/timetable-sample.pdf"))]), "tt.pdf");
  const up = await call("POST", `${c.base}/timetable-import`, { token: c.cr.token, form }); assert.equal(up.status, 202, JSON.stringify(up.data));
  let r; do { await wait(400); r = (await call("GET", `${c.base}/timetable-import/${up.data.id}`, { token: c.cr.token })).data; } while (r.status === "reading");
  assert.equal(r.status, "ready", r.error); const t = r.tables[0]; assert.equal(t.entries.length, 42);
  const dbms = t.subjects.find((s) => s.key === "DBMS"); assert.equal(dbms.name, "Database Management Systems"); assert.equal(dbms.subjectId, c.db.id); assert.equal(t.subjects.find((s) => s.key === "DBMS|lab").subjectId, c.lab.id);
  assert.equal((await call("GET", `${c.base}/timetable-import/${up.data.id}`, { token: c.a.token })).status, 403);
  const entries = t.entries.map((e) => ({ day: e.day, slotIndex: e.slotIndex, hours: e.hours, batch: e.batch, lab: e.lab, key: e.short + (e.lab ? "|lab" : ""), teacher: e.teacher, room: e.room }));
  const clash = await call("POST", `${c.base}/timetable-import/apply`, { token: c.cr.token, body: { subjects: t.subjects, entries: [...entries, entries[0]] } }); assert.equal(clash.status, 400); assert.match(clash.data.error, /Mon 08:30/);
  const ok = await call("POST", `${c.base}/timetable-import/apply`, { token: c.cr.token, body: { subjects: t.subjects.map((s) => ({ ...s, shortName: s.short })), entries } }); assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.deepEqual([ok.data.lectures, ok.data.labs], [26, 16]);
  const tt = (await call("GET", `${c.base}/timetable`, { token: c.a.token })).data.timetable, lab = tt.find((s) => s.dayOfWeek === 0 && s.slotIndex === 6).labSlots.find((l) => l.batchNumber === 1);
  assert.equal(lab.room, "SCC Lab"); assert.equal(lab.isLabPair, true); assert.equal(lab.subject.name, "DBMS Lab");
});
test("one-time password from a rep, never for another rep", async () => {
  const c = await setup(), reset = (by, u) => call("POST", `${c.base}/members/${u.id}/reset-password`, { token: by.token });
  assert.equal((await reset(c.a, c.b)).status, 403); assert.equal((await reset(c.cr, c.cr)).status, 400);
  await wait(1100); // tokens record whole seconds
  const r = await reset(c.cr, c.a); assert.equal(r.status, 200);
  assert.equal((await call("GET", "/auth/me", { token: c.a.token })).status, 401, "old sessions end");
  const l = await call("POST", "/auth/login", { body: { email: c.a.email, password: r.data.temporaryPassword } }); assert.equal(l.status, 200);
  assert.equal((await call("GET", `${c.base}/attendance/stats`, { token: l.data.token })).status, 403, "must choose a new one first");
  await call("PATCH", `${c.base}/members/${c.b.id}`, { token: c.cr.token, body: { role: "sr" } }); assert.equal((await reset(c.cr, c.b)).status, 403);
});
test("forgot password by email: works once, tells strangers nothing", { skip: !process.env.TEST_MAIL }, async () => {
  const u = await newUser("Forget Ful"), box = async () => (await (await fetch(process.env.TEST_MAIL)).json()).filter((m) => m.to[0].email === u.email);
  const ask = (email) => call("POST", "/auth/forgot-password", { body: { email } });
  assert.deepEqual((await ask("nobody@example.com")).data, (await ask(u.email)).data);
  await wait(1100); const [m] = await box(); assert.match(m.subject, /Reset/); const token = m.textContent.match(/reset-password#(\S+)/)[1];
  const set = (t, password) => call("POST", "/auth/reset-password", { body: { token: t, password } });
  assert.equal((await set(token, "short")).status, 400); assert.equal((await set("x".repeat(43), "brand-new-pass")).status, 400);
  assert.equal((await set(token, "brand-new-pass")).status, 200); assert.equal((await set(token, "another-pass-1")).status, 400, "only once");
  assert.equal((await call("GET", "/auth/me", { token: u.token })).status, 401);
  assert.equal((await call("POST", "/auth/login", { body: { email: u.email, password: "brand-new-pass" } })).status, 200);
  for (let i = 0; i < 6; i++) await ask(u.email); await wait(900); assert.ok((await box()).length <= 3, "no flood of emails");
});
