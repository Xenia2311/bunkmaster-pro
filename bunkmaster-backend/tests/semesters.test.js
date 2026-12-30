const test = require("node:test"), assert = require("node:assert/strict");
const { call, newUser, newClass } = require("./helpers");
const iso = (d) => d.toISOString().slice(0, 10), now = () => new Date(Date.now() + 5.5 * 3600000), off = (n) => { const d = now(); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const mon = () => { const d = now(); do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() !== 1); return iso(d); };

async function setup() {
  const cr = await newUser("Class Rep"), a = await newUser("Asha Two"), s = (await newClass(cr)).data.section, base = `/sections/${s.id}`;
  await call("POST", "/sections/join", { token: a.token, body: { joinCode: s.joinCode, batchNumber: 3 } });
  const as = (method, path, body, u = cr) => call(method, `${base}${path}`, { token: u.token, body });
  await as("PATCH", "", { semesterStartDate: off(-40) }); await as("PATCH", `/members/${a.id}`, { rollNumber: 7 });
  const sub = (await as("POST", "/subjects", { name: "DBMS" })).data.subject;
  await as("PUT", "/timetable/0/0", { subjectId: sub.id }); await as("PUT", "/timetable/0/1", { subjectId: sub.id });
  const slot = (await as("GET", "/timetable")).data.timetable.find((t) => t.dayOfWeek === 0 && t.slotIndex === 0);
  await as("PATCH", "/attendance/bulk", { date: mon(), entries: [{ userId: a.id, subjectId: sub.id, timetableSlotId: slot.id, status: "attended" }] });
  const second = (await as("GET", `/day-changes/${mon()}`)).data.classes[1]; await as("POST", "/day-changes", { date: mon(), classes: [second], notify: true });
  await as("POST", "/extra-lectures", { date: off(-2), subjectId: sub.id, startTime: "18:00", attendance: [{ userId: a.id, status: "missed" }] });
  await as("POST", "/holidays", { date: off(-10), name: "Old holiday", type: "college" }); await as("POST", "/holidays", { date: off(20), name: "New holiday", type: "college" });
  return { cr, a, s, base, as, sub };
}
const stat = async (path, u) => { const [x] = (await call("GET", `${path}/attendance/stats`, { token: u.token })).data.stats; return x && [x.attended, x.conducted]; };

test("a finished semester is kept, readable and locked; the class starts clean with the same people", async () => {
  const c = await setup(); assert.deepEqual(await stat(c.base, c.a), [1, 2]);
  const go = { keepOld: true, oldName: "Semester 5", newName: "Semester 6", startDate: off(0) };
  assert.equal((await c.as("POST", "/semesters", go, c.a)).status, 403);
  assert.equal((await c.as("POST", "/semesters", { ...go, oldName: "" })).status, 400);
  const both = await Promise.all([c.as("POST", "/semesters", go), c.as("POST", "/semesters", go)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], "pressing twice does it once");
  const past = both.find((r) => r.status === 201).data.pastId, old = `/sections/${past}`;

  assert.equal((await c.as("GET", "/subjects")).data.subjects.length, 0);
  const tt = (await c.as("GET", "/timetable")).data.timetable; assert.equal(tt.length, 45); assert.ok(tt.every((t) => !t.subject));
  assert.deepEqual((await c.as("GET", "/holidays")).data.holidays.map((h) => h.name), ["New holiday"]);
  assert.equal((await c.as("GET", "/announcements")).data.announcements.length, 0);
  const people = (await c.as("GET", "")).data; assert.equal(people.section.joinCode, c.s.joinCode); assert.equal(people.members.find((m) => m.rollNumber === 7).batchNumber, 3);

  assert.deepEqual(await stat(old, c.a), [1, 2], "old marks untouched"); await call("GET", `${old}/attendance/${off(0)}`, { token: c.a.token }); assert.deepEqual(await stat(old, c.a), [1, 2]);
  assert.equal((await call("GET", `${old}/attendance/report`, { token: c.cr.token })).data.rows.length, 2);
  for (const [m, p, b] of [["POST", "/subjects", { name: "X" }], ["PATCH", "/me", { batchNumber: 2 }], ["POST", "/attendance/sync", {}], ["DELETE", `/subjects/${c.sub.id}`]]) assert.equal((await call(m, old + p, { token: c.cr.token, body: b })).status, 403, m + p);
  const me = (await call("GET", "/auth/me", { token: c.a.token })).data.memberships; assert.deepEqual(me.map((m) => [m.sectionId, m.section.semester]), [[c.s.id, "Semester 6"], [past, "Semester 5"]]);
  const late = await newUser("New Student"); assert.equal((await call("POST", "/sections/join", { token: late.token, body: { joinCode: c.s.joinCode } })).status, 201);
  assert.equal((await call("GET", `${old}/subjects`, { token: late.token })).status, 403, "new students can't see it");

  // The new semester works, and past marks don't leak into it
  const n = (await c.as("POST", "/subjects", { name: "DBMS" })).data.subject; await c.as("PUT", "/timetable/0/0", { subjectId: n.id }); assert.deepEqual((await stat(c.base, c.a))?.[1], 0);
  assert.equal((await c.as("POST", `/semesters/${past}/restore`)).status, 409);
  assert.equal((await c.as("DELETE", `/semesters/${past}`, {})).status, 400); assert.equal((await c.as("DELETE", `/semesters/${past}`, { confirm: "DELETE" })).status, 200);
  assert.equal((await c.as("GET", "/semesters")).data.past.length, 0); assert.equal((await c.as("GET", "/subjects")).data.subjects.length, 1);
});
test("started by mistake: everything comes back", async () => {
  const c = await setup(), { data } = await c.as("POST", "/semesters", { keepOld: true, oldName: "Semester 5", startDate: off(3) });
  assert.equal((await c.as("POST", `/semesters/${data.pastId}/restore`)).status, 200);
  assert.deepEqual(await stat(c.base, c.a), [1, 2]); assert.equal((await c.as("GET", "/holidays")).data.holidays.length, 2); assert.equal((await c.as("GET", "/timetable")).data.timetable.length, 45);
  assert.equal((await call("GET", "/auth/me", { token: c.a.token })).data.memberships.length, 1);
});
test("deleting the old semester needs the word, and keeps the people", async () => {
  const c = await setup(), go = { keepOld: false, startDate: off(0) };
  assert.equal((await c.as("POST", "/semesters", go)).status, 400); assert.equal((await c.as("GET", "/subjects")).data.subjects.length, 1);
  assert.equal((await c.as("POST", "/semesters", { ...go, confirm: "DELETE" })).status, 201);
  assert.equal((await c.as("GET", "/subjects")).data.subjects.length, 0); assert.equal((await c.as("GET", "")).data.members.length, 2); assert.equal((await c.as("GET", "/semesters")).data.past.length, 0);
  assert.equal((await c.as("POST", "/semesters", { ...go, confirm: "DELETE" })).status, 409);
});
test("a former rep can still get a one-time password from the current one", async () => {
  const c = await setup(); await c.as("PATCH", `/members/${c.a.id}`, { role: "sr" }); await c.as("POST", "/semesters", { keepOld: true, oldName: "S5", startDate: off(0) });
  await c.as("PATCH", `/members/${c.a.id}`, { role: "student" }); assert.equal((await c.as("POST", `/members/${c.a.id}/reset-password`)).status, 200);
});
