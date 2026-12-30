const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const { call, newUser, newClass } = require("./helpers");
const iso = (d) => d.toISOString().slice(0, 10), now = () => new Date(Date.now() + 5.5 * 3600000);
const monday = (weeksAgo) => { const d = now(); do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() !== 1); d.setUTCDate(d.getUTCDate() - 7 * weeksAgo); return iso(d); };
const plus = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

async function setup() {
  const cr = await newUser("Class Rep"), a = await newUser("Asha Two"), s = (await newClass(cr)).data.section, base = `/sections/${s.id}`;
  await call("POST", "/sections/join", { token: a.token, body: { joinCode: s.joinCode, batchNumber: 2 } });
  const as = (method, p, body, u = cr) => call(method, `${base}${p}`, { token: u.token, body }), start = monday(6);
  await as("PATCH", "", { semesterStartDate: start });
  const mk = async (name) => (await as("POST", "/subjects", { name })).data.subject.id, one = await mk("DBMS"), two = await mk("Networks");
  await as("PUT", "/timetable/0/0", { subjectId: one, from: start }); await as("PUT", "/timetable/0/1", { subjectId: one, from: start });
  await as("PUT", "/timetable/0/5", { labAssignments: [{ batchNumber: 2, subjectId: one, isLabPair: true }], from: start });
  const day = async (d, u = a) => (await as("GET", `/attendance/${d}`, undefined, u)).data.records.map((r) => `${r.slotIndex ?? "x"}:${r.subject.name}`);
  return { cr, a, s, base, as, one, two, start, day, info: async () => (await as("GET", "/timetable")).data };
}

test("a new timetable starts on its date and leaves earlier weeks alone", async () => {
  const c = await setup(), old = monday(4), change = monday(2);
  assert.equal((await c.info()).from, null, "the first one covers the whole semester");
  for (const [slot, id] of [[0, c.two], [1, null]]) await c.as("PUT", `/timetable/0/${slot}`, { subjectId: id, from: change });
  await c.as("PUT", "/timetable/0/5", { labAssignments: [{ batchNumber: 2, subjectId: null, isLabPair: false }], from: change });
  await c.as("POST", "/timetable/resync", {});
  const t = await c.info(); assert.equal(t.from, change); assert.deepEqual(t.earlier, [{ from: null, to: plus(change, -1) }]);
  assert.deepEqual(await c.day(old), ["0:DBMS", "1:DBMS", "5:DBMS"]); assert.deepEqual(await c.day(change), ["0:Networks"]); assert.deepEqual(await c.day(monday(0)), ["0:Networks"]);
  const then = (await c.as("GET", `/timetable?date=${old}`)).data.timetable; assert.equal(then.length, 45); assert.equal(then.find((s) => !s.dayOfWeek && s.slotIndex === 5).labSlots[0].isLabPair, true);
  // A late joiner's past is filled in from the timetable of that time
  const late = await newUser("Late Joiner"); await call("POST", "/sections/join", { token: late.token, body: { joinCode: c.s.joinCode, batchNumber: 2 } });
  await c.as("PATCH", `/attendance/catchup/${late.id}`, { from: c.start, to: iso(now()), status: "attended" });
  const by = Object.fromEntries((await c.as("GET", "/attendance/stats", undefined, late)).data.stats.map((s) => [s.name, s.conducted]));
  const weeks = 1 + Math.floor((new Date(iso(now())) - new Date(change)) / 604800000); assert.deepEqual(by, { DBMS: 12, Networks: weeks });
  // Cancelling and rescheduling look at the right timetable too
  const classes = (await c.as("GET", `/day-changes/${old}`)).data.classes; assert.deepEqual(classes.map((x) => [x.slotIndex, x.hours]), [[0, 1], [1, 1], [5, 2]]);
  assert.equal((await c.as("DELETE", `/subjects/${c.one}`)).status, 200); assert.deepEqual(await c.day(old), [], "a deleted subject doesn't break old weeks");
});
test("a third timetable, a correction and one that starts earlier than the last", async () => {
  const c = await setup(), put = (id, from) => c.as("PUT", "/timetable/0/0", { subjectId: id, from });
  await put(c.two, monday(3)); await put(c.one, monday(1)); assert.equal((await c.info()).earlier.length, 2);
  await c.as("PUT", "/timetable/0/1", { subjectId: c.two }); assert.equal((await c.info()).earlier.length, 2, "a correction isn't a new timetable");
  assert.deepEqual(await c.day(monday(2)), ["0:Networks", "1:DBMS", "5:DBMS"]);
  const slots = [{ day: 0, slotIndex: 2, hours: 1, key: "n" }], subjects = [{ key: "n", subjectId: c.two, name: "Networks" }];
  const r = await c.as("POST", "/timetable-import/apply", { subjects, entries: slots, from: monday(2) }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const t = await c.info(); assert.equal(t.from, monday(2)); assert.deepEqual(t.earlier.map((v) => v.to), [plus(monday(3), -1), plus(monday(2), -1)]);
  assert.deepEqual(await c.day(monday(3)), ["0:Networks", "1:DBMS", "5:DBMS"]); assert.deepEqual(await c.day(monday(2)), ["2:Networks"]); assert.deepEqual(await c.day(monday(0)), ["2:Networks"]);
});
test("a timetable for next week doesn't touch this one", async () => {
  const c = await setup(), next = plus(monday(0), 14); await c.as("PUT", "/timetable/0/0", { subjectId: c.two, from: next }); await c.as("POST", "/timetable/resync", {});
  assert.deepEqual(await c.day(monday(0)), ["0:DBMS", "1:DBMS", "5:DBMS"]); assert.equal((await c.as("GET", `/timetable?date=${next}`)).data.timetable[0].subject.name, "Networks");
});
test("not following the timetable: only added lectures count, and it can start again", async () => {
  const c = await setup(), off = monday(2), mon = monday(1);
  await c.day(mon); assert.equal((await c.as("POST", "/timetable/pause", { from: off }, c.a)).status, 403);
  assert.equal((await c.as("POST", "/timetable/pause", { from: off })).status, 200); assert.deepEqual(await c.day(mon), []); assert.equal((await c.day(monday(3))).length, 3); assert.equal((await c.info()).pausedFrom, off);
  // What really happened that day, marked in one go
  for (const [subjectId, startTime] of [[c.two, "09:30"], [c.two, "10:30"]]) assert.equal((await c.as("POST", "/extra-lectures", { date: mon, subjectId, startTime })).status, 201);
  const { extras } = (await c.as("GET", `/attendance/class/${mon}`)).data; assert.deepEqual(extras.map((e) => e.startTime), ["09:30", "10:30"]);
  const mark = (extraLectureId, subjectId = c.two) => c.as("PATCH", "/attendance/bulk", { date: mon, entries: [c.cr, c.a].map((u) => ({ userId: u.id, subjectId, extraLectureId, status: u === c.a ? "missed" : "attended" })) });
  assert.equal((await mark(extras[0].id)).status, 200); assert.equal((await mark(extras[0].id, c.one)).status, 400); assert.equal((await mark("nope")).status, 400);
  const back = (await c.as("GET", `/attendance/class/${mon}`)).data.records; assert.equal(back.length, 2); assert.ok(back.every((r) => r.extraLectureId === extras[0].id));
  assert.deepEqual((await c.as("GET", "/attendance/stats", undefined, c.a)).data.stats.map((s) => [s.name, s.attended, s.conducted]), [["DBMS", 0, 0], ["Networks", 0, 1]]);
  // Followed again from this Monday: the weeks between stay empty
  assert.equal((await c.as("POST", "/timetable/resume", { from: monday(0) })).status, 200); assert.equal((await c.day(monday(0))).length, 3); assert.deepEqual(await c.day(mon), ["x:Networks", "x:Networks"]); assert.equal((await c.day(monday(3))).length, 3);
  assert.equal((await c.as("POST", "/timetable/resume", { from: monday(0) })).status, 409);
});
test("earlier timetables move with a finished semester and come back", async () => {
  const c = await setup(); await c.as("PUT", "/timetable/0/0", { subjectId: c.two, from: monday(2) });
  const { data } = await c.as("POST", "/semesters", { keepOld: true, oldName: "S5", startDate: iso(now()) }); assert.deepEqual([(await c.info()).from, (await c.info()).earlier.length], [null, 0]);
  const old = (await call("GET", `/sections/${data.pastId}/timetable?date=${monday(4)}`, { token: c.a.token })).data; assert.equal(old.timetable[0].subject.name, "DBMS"); assert.equal(old.from, monday(2));
  await c.as("POST", `/semesters/${data.pastId}/restore`); assert.equal((await c.info()).from, monday(2)); assert.equal((await c.day(monday(4)))[0], "0:DBMS");
});
test("the college's own layout: Mo to Sa, DS31 to DS34, rooms, key on the next page", { timeout: 60000 }, async () => {
  const c = await setup(), form = new FormData(); form.append("file", new Blob([fs.readFileSync(path.join(__dirname, "../prisma/demo/timetable-class-codes.pdf"))]), "t.pdf");
  const { data } = await call("POST", `${c.base}/timetable-import`, { token: c.cr.token, form }); let r;
  do { await new Promise((x) => setTimeout(x, 400)); r = (await c.as("GET", `/timetable-import/${data.id}`)).data; } while (r.status === "reading");
  const t = r.tables[0]; assert.equal(t.entries.length, 32); assert.ok(t.entries.every((e) => e.sure)); assert.equal(t.startDate, "2026-07-14");
  assert.ok(t.entries.some((e) => e.day === 1 && e.slotIndex === 7 && e.batch === 1 && e.short === "DT" && e.lab && e.room === "504"));
  assert.ok(t.subjects.filter((s) => !s.lab).every((s) => s.teacher), "every teacher in the key is found");
  assert.deepEqual(t.subjects.find((s) => s.key === "DI&VP") && [t.subjects.find((s) => s.key === "DI&VP").name, t.subjects.find((s) => s.key === "DI&VP").teacher], ["Digital Image and Video Processing", "Prof. Anita Bhosle"]);
});
test("an aSc timetable: rooms and teachers in the corners, the key in columns", { timeout: 60000 }, async () => {
  const c = await setup(), form = new FormData(); form.append("file", new Blob([fs.readFileSync(path.join(__dirname, "../prisma/demo/timetable-asc.pdf"))]), "t.pdf");
  const { data } = await call("POST", `${c.base}/timetable-import`, { token: c.cr.token, form }); let r;
  do { await new Promise((x) => setTimeout(x, 400)); r = (await c.as("GET", `/timetable-import/${data.id}`)).data; } while (r.status === "reading");
  const t = r.tables[0], find = (day, slotIndex, batch = null) => { const e = t.entries.find((x) => x.day === day && x.slotIndex === slotIndex && x.batch === batch); return e && [e.short, e.lab, e.teacher, e.room, e.hours]; };
  assert.equal(t.entries.length, 32); assert.ok(t.entries.every((e) => e.sure)); assert.equal(t.startDate, "2026-07-06");
  assert.deepEqual(find(0, 2), ["AI", false, "AM", "Room 307", 1]); assert.deepEqual(find(2, 5, 2), ["CN", true, "PD", "CC and M Lab", 2]); assert.deepEqual(find(4, 7, 1), ["DT", true, "SM", "C&I Lab", 2]); assert.deepEqual(find(1, 5, 3), ["DI&VP", true, null, "TCC-4", 2]);
  assert.equal(t.subjects.find((s) => s.key === "AI").teacher, "Dr. Asha Example"); assert.equal(t.subjects.find((s) => s.key === "DT|lab").name, "Drone Technology Lab"); assert.match(t.notes.join(" "), /Minor degree lectures were left out/); assert.ok(!t.subjects.some((s) => /^(ES|IT|IM)/.test(s.key)));
  const entries = t.entries.map((e) => ({ day: e.day, slotIndex: e.slotIndex, hours: e.hours, batch: e.batch, lab: e.lab, key: e.short + (e.lab ? "|lab" : ""), teacher: e.teacher, room: e.room }));
  const saved = await c.as("POST", "/timetable-import/apply", { subjects: t.subjects.map((s) => ({ ...s, shortName: s.short })), entries, from: iso(now()) }); assert.equal(saved.status, 200, JSON.stringify(saved.data));
});
test("a teacher joins later, and another is replaced in labs too", async () => {
  const c = await setup(), get = async () => (await c.as("GET", "/subjects/teachers")).data;
  assert.deepEqual((await get()).without.map((s) => s.name), ["DBMS", "Networks"]);
  const subjects = [{ key: "a", subjectId: c.one, name: "DBMS", teacher: "Ms. Old" }, { key: "b", subjectId: c.two, name: "Networks" }], entries = [{ day: 0, slotIndex: 0, hours: 1, key: "a" }, { day: 0, slotIndex: 5, hours: 2, batch: 2, lab: true, key: "b", teacher: "Ms. Old" }, { day: 1, slotIndex: 5, hours: 2, batch: 1, lab: true, key: "b", teacher: "Dr. Stays" }];
  await c.as("POST", "/timetable-import/apply", { subjects, entries, from: c.start });
  const t = await get(); assert.deepEqual(t.without, []); assert.deepEqual(t.teachers.find((x) => x.name === "Ms. Old").subjects.map((s) => s.name), ["DBMS", "Networks"]);
  const swap = (body, u) => c.as("POST", "/subjects/replace-teacher", body, u);
  assert.equal((await swap({ from: "Ms. Old", to: "Mr. New", subjectIds: [c.one] }, c.a)).status, 403); assert.equal((await swap({ from: "Nobody", to: "X", subjectIds: [c.one] })).status, 404);
  assert.equal((await swap({ from: "Ms. Old", to: "Mr. New", subjectIds: [c.one, c.two] })).status, 200);
  assert.deepEqual((await get()).teachers.map((x) => x.name), ["Dr. Stays", "Mr. New"]);
  const day = (await c.as("GET", `/attendance/${monday(0)}`, undefined, c.a)).data.records; assert.deepEqual(day.map((r) => r.teacher), ["Mr. New", "Mr. New"]);
  await swap({ from: "Mr. New", to: "", subjectIds: [c.one] }); assert.deepEqual((await get()).without.map((s) => s.name), ["DBMS"], "nobody assigned yet");
});
test("a room changes for one day, for one batch, and goes back", async () => {
  const c = await setup(), d = monday(0), classes = async () => (await c.as("GET", `/day-changes/${d}`)).data.classes, rooms = (list, notify, u) => c.as("PUT", `/day-changes/${d}/rooms`, { rooms: list, notify }, u);
  const [first, , lab] = await classes(); assert.equal((await rooms([{ ...first, room: "202" }], true, c.a)).status, 403);
  assert.equal((await rooms([{ ...first, room: "Room 202" }, { ...lab, room: "SCC-1" }], true)).data.changed, 2);
  const mine = async (u, day = d) => (await c.as("GET", `/attendance/${day}`, undefined, u)).data.records.map((r) => r.roomNow); assert.deepEqual(await mine(c.a), ["Room 202", null, "SCC-1"]); assert.deepEqual(await mine(c.cr), ["Room 202", null]); assert.deepEqual(await mine(c.a, monday(1)), [null, null, null]);
  const [n] = (await c.as("GET", "/announcements")).data.announcements; assert.match(n.title, /^Room change on Mon/); assert.match(n.body, /8:30 DBMS: Room 202\n1:15 DBMS \(batch 2\): SCC-1/);
  assert.equal((await rooms([{ ...first, room: "Room 202" }], true)).data.changed, 0, "the same again posts nothing"); assert.equal((await rooms([{ ...first, room: "" }], false)).data.changed, 1); assert.deepEqual(await mine(c.cr), [null, null]);
});
