// "Just for me": one person, the same engine, nothing reaching anyone else
const test = require("node:test"), assert = require("node:assert/strict");
const { call, newUser, newClass, join } = require("./helpers");
const iso = (d) => d.toISOString().slice(0, 10), ago = (n) => iso(new Date(Date.now() + 5.5 * 3600000 - n * 86400000));
const start = ago(27);
async function mine(u, x = {}) { return call("POST", "/sections/personal", { token: u.token, body: { semesterStartDate: start, ...x } }); }
async function filled(u) {
  const s = (await mine(u)).data.section, base = `/sections/${s.id}`, as = (m, p, body) => call(m, base + p, { token: u.token, body });
  const sub = (await as("POST", "/subjects", { name: "DBMS", teacher: "Prof. Anita Bhosle" })).data.subject;
  for (let d = 0; d < 5; d += 1) await as("PUT", `/timetable/${d}/0`, { subjectId: sub.id });
  return { s, base, as, sub };
}
const stats = async (c) => (await c.as("GET", "/attendance/stats")).data;

test("set up, catch up on past days, fix one, and the numbers are right", async () => {
  const u = await newUser("Asha"), c = await filled(u);
  assert.equal(c.s.name, "Just me"); assert.equal(c.s.joinCode, null);
  const me = (await call("GET", "/auth/me", { token: u.token })).data.memberships[0]; assert.equal(me.section.personal, true); assert.equal(me.section.joinCode, null); assert.equal(me.section.name, "Just me");
  const caught = await c.as("PATCH", `/attendance/catchup/${u.id}`, { from: start, to: ago(1), status: "attended" }); assert.ok(caught.data.updated >= 18, JSON.stringify(caught.data));
  let d = 1; while ([0, 6].includes(new Date(`${ago(d)}T00:00:00Z`).getUTCDay())) d += 1;
  const [rec] = (await c.as("GET", `/attendance/${ago(d)}`)).data.records; assert.equal((await c.as("PATCH", `/attendance/${rec.id}`, { status: "missed" })).status, 200);
  const s = JSON.stringify(await stats(c)); assert.match(s, new RegExp(`"attended":${caught.data.updated - 1}`));
});
test("nobody can join, be imported or see it", async () => {
  const u = await newUser("Asha"), x = await newUser("Other"), c = await filled(u);
  assert.equal((await call("GET", `${c.base}/attendance/stats`, { token: x.token })).status, 403); assert.equal((await call("GET", c.base, { token: x.token })).status, 403);
  assert.equal((await call("POST", "/sections/join", { token: x.token, body: { joinCode: `me-${c.s.id}` } })).status, 404);
  assert.equal((await c.as("POST", "/bulk-import", { members: [{ name: "Bob", email: "bob_x@example.com" }] })).status, 403);
  assert.equal((await c.as("PATCH", `/members/${u.id}`, { role: "student" })).status, 403); assert.equal((await c.as("DELETE", `/members/${u.id}`)).status, 400);
  assert.equal((await c.as("GET", "")).data.section.joinCode, null);
});
test("a class and a personal space live side by side and don't mix", async () => {
  const cr = await newUser("Class Rep"), u = await newUser("Asha"), k = (await newClass(cr)).data.section; await join(u, k); const c = await filled(u);
  await c.as("POST", "/day-changes", { date: ago(-1), wholeDay: true });
  assert.equal((await call("GET", `/sections/${k.id}/holidays`, { token: cr.token })).data.holidays.length, 0); assert.equal((await call("GET", `/sections/${k.id}/subjects`, { token: u.token })).data.subjects.length, 0);
  assert.equal((await call("GET", "/auth/me", { token: u.token })).data.memberships.length, 2);
  assert.equal((await call("DELETE", `/sections/${k.id}`, { token: cr.token, body: { confirm: "DELETE" } })).status, 403, "a class can't be deleted this way"); assert.equal((await call("DELETE", `/sections/${k.id}`, { token: u.token, body: { confirm: "DELETE" } })).status, 403);
  assert.equal((await c.as("DELETE", "", {})).status, 400); assert.equal((await c.as("DELETE", "", { confirm: "DELETE" })).status, 200);
  assert.equal((await call("GET", "/auth/me", { token: u.token })).data.memberships.length, 1); assert.equal((await call("GET", `/sections/${k.id}`, { token: u.token })).status, 200);
});
test("names, limits, two people with the same name, and other branches' classes aren't affected", async () => {
  const u = await newUser("Asha"), b = await newUser("Bina"); assert.equal((await mine(u)).status, 201); assert.equal((await mine(u)).status, 409); assert.equal((await mine(b)).status, 201);
  for (const title of ["Minor degree", "C", "D"]) assert.equal((await mine(u, { title })).status, 201); assert.equal((await mine(u, { title: "E" })).status, 409);
  assert.equal((await mine(b, { semesterStartDate: "2020-01-01", title: "Z" })).status, 400); assert.equal((await mine(b, { title: "Y", semesterStartDate: "" })).status, 400);
  assert.equal((await call("POST", "/sections", { token: b.token, body: { branch: "OTHER", year: "First" } })).status !== 500, true);
});
test("a new semester, going back, and the assistant all work alone", async () => {
  const u = await newUser("Asha"), c = await filled(u); await c.as("PATCH", `/attendance/catchup/${u.id}`, { from: start, to: ago(1), status: "attended" });
  const a = (await c.as("POST", "/assistant", { text: `extra DBMS lecture ${ago(-3)} 6pm`, today: ago(0) })).data; assert.ok(!a.plan.facts.some(([k]) => k === "For")); assert.match((await c.as("POST", "/assistant", { text: `DBMS assignment due ${ago(-3)}`, today: ago(0) })).data.reply, /reminder for you/);
  assert.equal((await c.as("PATCH", "", { title: "My record" })).data.section.name, "My record");
  const r = await c.as("POST", "/semesters", { keepOld: true, oldName: "Sem 5", newName: "Sem 6", startDate: ago(0) }); assert.equal(r.status, 201, JSON.stringify(r.data));
  const all = (await call("GET", "/auth/me", { token: u.token })).data.memberships; assert.equal(all.length, 2); assert.ok(all.every((m) => m.section.personal && m.section.name === "My record" && m.section.joinCode === null));
  assert.equal((await c.as("DELETE", "", { confirm: "DELETE" })).status, 200); assert.equal((await call("GET", "/auth/me", { token: u.token })).data.memberships.length, 0, "past semesters go with it");
});
