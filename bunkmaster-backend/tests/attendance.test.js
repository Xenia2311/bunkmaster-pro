const test = require("node:test");
const assert = require("node:assert/strict");
const { call, newUser, newClass, join, nextWeekday, subject, slot, day } = require("./helpers");

async function setup() {
  const cr = await newUser("Class Rep");
  const { data } = await newClass(cr);
  return { cr, section: data.section };
}

test("two colleges can both have the same branch and year", async () => {
  const a = await newClass(await newUser()); const b = await newClass(await newUser());
  assert.equal(a.status, 201); assert.equal(b.status, 201);
});

test("a student can change their own lab batch, but not their role", async () => {
  const { section } = await setup();
  const s = await newUser(); await join(s, section, 1);
  const r = await call("PATCH", `/sections/${section.id}/me`, { token: s.token, body: { batchNumber: 3 } });
  assert.equal(r.status, 200); assert.equal(r.data.batchNumber, 3);
  await call("PATCH", `/sections/${section.id}/me`, { token: s.token, body: { batchNumber: 3, role: "cr" } });
  const me = await call("GET", "/auth/me", { token: s.token });
  assert.equal(me.data.memberships[0].role, "student");
});

test("the only class rep cannot be demoted", async () => {
  const { cr, section } = await setup();
  const r = await call("PATCH", `/sections/${section.id}/members/${cr.id}`, { token: cr.token, body: { role: "student" } });
  assert.equal(r.status, 400);
});

test("a class rep cannot edit another class's extra lecture records", async () => {
  const a = await setup(), b = await setup();
  const subj = await subject(a.cr, a.section, "Maths");
  const date = nextWeekday(0, -14);
  const ex = await call("POST", `/sections/${a.section.id}/extra-lectures`, { token: a.cr.token,
    body: { date, subjectId: subj.id, attendance: [{ userId: a.cr.id, status: "attended" }] } });
  assert.equal(ex.status, 201);
  const list = await call("GET", `/sections/${a.section.id}/extra-lectures`, { token: a.cr.token });
  const recordId = list.data.extraLectures[0].attendance[0].recordId;
  const r = await call("PATCH", `/sections/${b.section.id}/extra-lectures/${ex.data.extraLecture.id}/attendance`,
    { token: b.cr.token, body: { recordId, status: "missed" } });
  assert.equal(r.status, 404);
});

test("the day view only shows classes from the selected section", async () => {
  const a = await setup(), b = await setup();
  const both = await newUser(); await join(both, a.section); await join(both, b.section);
  const sa = await subject(a.cr, a.section, "A-subj"), sb = await subject(b.cr, b.section, "B-subj");
  await slot(a.cr, a.section, 0, 0, { subjectId: sa.id }); await slot(b.cr, b.section, 0, 1, { subjectId: sb.id });
  const date = nextWeekday(0);
  await day(both, a.section, date);
  const recs = await day(both, b.section, date);
  assert.deepEqual(recs.map((r) => r.subject.name), ["B-subj"]);
});

test("a rescheduled lab stays cancelled on the old date and moves only for its batch", async () => {
  const { cr, section } = await setup();
  const b1 = await newUser(), b2 = await newUser(); await join(b1, section, 1); await join(b2, section, 2);
  const lab = await subject(cr, section, "DBMS Lab");
  const s = await slot(cr, section, 1, 0, { labAssignments: [{ batchNumber: 2, subjectId: lab.id }] });
  const date = nextWeekday(1);
  const c = await call("POST", `/sections/${section.id}/cancellations`, { token: cr.token, body: { date, timetableSlotId: s.id, subjectId: lab.id } });
  const opts = await call("GET", `/sections/${section.id}/cancellations/${c.data.cancellation.id}/reschedule-options`, { token: cr.token });
  const o = opts.data.options.find((x) => x.date !== date);
  const rs = await call("POST", `/sections/${section.id}/cancellations/${c.data.cancellation.id}/reschedule`, { token: cr.token, body: { date: o.date, timetableSlotId: o.timetableSlotId } });
  assert.equal(rs.status, 200);
  assert.equal((await day(b1, section, o.date)).length, 0, "batch 1 must not get batch 2's make-up lab");
  assert.equal((await day(b2, section, o.date)).filter((r) => r.subject.name === "DBMS Lab").length, 1);
  const late = await newUser(); await join(late, section, 2);
  assert.deepEqual((await day(late, section, date)).map((r) => r.status), ["cancelled"], "late joiner sees old date as cancelled");
  assert.equal((await day(late, section, o.date)).length, 1, "late joiner also gets the make-up class");
  const un = await call("POST", `/sections/${section.id}/cancellations/${c.data.cancellation.id}/unschedule`, { token: cr.token });
  assert.equal(un.status, 200);
  assert.equal((await day(b2, section, o.date)).length, 0);
});

test("undoing a cancelled 2-hour lab restores both hours", async () => {
  const { cr, section } = await setup();
  const lab = await subject(cr, section, "OS Lab");
  const first = await slot(cr, section, 2, 1, { labAssignments: [{ batchNumber: 1, subjectId: lab.id, isLabPair: true }] });
  await slot(cr, section, 2, 2, { labAssignments: [{ batchNumber: 1, subjectId: lab.id }] });
  const date = nextWeekday(2);
  const c = await call("POST", `/sections/${section.id}/cancellations`, { token: cr.token, body: { date, timetableSlotId: first.id, subjectId: lab.id } });
  await call("DELETE", `/sections/${section.id}/cancellations/${c.data.cancellation.id}`, { token: cr.token });
  const left = await call("GET", `/sections/${section.id}/cancellations`, { token: cr.token });
  assert.equal(left.data.cancellations.length, 0);
});

test("changing the timetable removes the old lecture from upcoming days", async () => {
  const { cr, section } = await setup();
  const x = await subject(cr, section, "Old"), y = await subject(cr, section, "New");
  const date = nextWeekday(3);
  await slot(cr, section, 3, 0, { subjectId: x.id }); await day(cr, section, date);
  await slot(cr, section, 3, 0, { subjectId: y.id });
  assert.deepEqual((await day(cr, section, date)).map((r) => r.subject.name), ["New"]);
});

test("adding a holiday clears unmarked classes on that day", async () => {
  const { cr, section } = await setup();
  const x = await subject(cr, section, "Maths"); await slot(cr, section, 4, 0, { subjectId: x.id });
  const date = nextWeekday(4);
  assert.equal((await day(cr, section, date)).length, 1);
  await call("POST", `/sections/${section.id}/holidays`, { token: cr.token, body: { date, name: "Holi" } });
  assert.equal((await day(cr, section, date)).length, 0);
});

test("a subject with a cancelled lecture can still be deleted", async () => {
  const { cr, section } = await setup();
  const x = await subject(cr, section, "Maths"); const s = await slot(cr, section, 0, 0, { subjectId: x.id });
  await call("POST", `/sections/${section.id}/cancellations`, { token: cr.token, body: { date: nextWeekday(0), timetableSlotId: s.id, subjectId: x.id } });
  const r = await call("DELETE", `/sections/${section.id}/subjects/${x.id}`, { token: cr.token });
  assert.equal(r.status, 200);
});

test("bulk attendance rejects subjects from another class, and is readable afterwards", async () => {
  const a = await setup(), b = await setup();
  const sa = await subject(a.cr, a.section, "A"), sb = await subject(b.cr, b.section, "B");
  const slotA = await slot(a.cr, a.section, 0, 0, { subjectId: sa.id });
  const date = nextWeekday(0, -14);
  const bad = await call("PATCH", `/sections/${a.section.id}/attendance/bulk`, { token: a.cr.token, body: { date, entries: [{ userId: a.cr.id, subjectId: sb.id, timetableSlotId: slotA.id, status: "missed" }] } });
  assert.equal(bad.status, 400);
  const ok = await call("PATCH", `/sections/${a.section.id}/attendance/bulk`, { token: a.cr.token, body: { date, entries: [{ userId: a.cr.id, subjectId: sa.id, timetableSlotId: slotA.id, status: "missed" }] } });
  assert.equal(ok.status, 200);
  const cls = await call("GET", `/sections/${a.section.id}/attendance/class/${date}`, { token: a.cr.token });
  assert.equal(cls.data.records[0].status, "missed");
});

test("bunk maths is exact at the target boundary", async () => {
  const { cr, section } = await setup();
  const x = await subject(cr, section, "Maths");
  const dates = [-60, -53, -46, -39].map((o) => nextWeekday(0, o));
  for (const [i, d] of dates.entries()) {
    await call("POST", `/sections/${section.id}/extra-lectures`, { token: cr.token, body: { date: d, subjectId: x.id, attendance: [{ userId: cr.id, status: i < 3 ? "attended" : "missed" }] } });
  }
  const st = async (t) => (await call("GET", `/sections/${section.id}/attendance/stats?target=${t}`, { token: cr.token })).data.stats[0];
  assert.match((await st(75)).prediction, /0 more|no more/i);      // 3/4 is exactly 75%
  assert.match((await st(80)).prediction, /next 1 class/);          // 4/5 = 80%
  assert.match((await st(100)).prediction, /out of reach|cannot/i); // one miss makes 100% impossible
});
