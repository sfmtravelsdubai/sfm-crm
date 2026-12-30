import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("distribute");
const site = "sfmtravels.co.in";
const add = async (n, extra) => (await t.call("POST", "/api/leads", { name: `Lead ${n}`, phone: `98765100${String(n).padStart(2, "0")}`, site, source: "phone", ...extra })).data.lead._id;
const employee = (name, email, role = "sales") => t.call("POST", "/api/users", { name, email, role, password: "staff-password" });

test("an employee can be added with a username and log in with it", async () => {
  assert.equal((await employee("Asha", "Asha.K")).status, 201);
  const cookie = await t.login("ASHA.k", "staff-password");
  assert.equal((await t.call("GET", "/api/me", null, cookie)).data.name, "Asha");
  assert.equal((await employee("Other", "asha.k")).status, 409);
  assert.equal((await employee("Bad", "has space")).status, 400);
  assert.equal((await employee("Mail", "Mail@Test.local", "ops")).status, 201);
});

test("an admin shares out unassigned open leads", async () => {
  const asha = (await t.call("GET", "/api/users")).data.find((u) => u.name === "Asha")._id;
  const ravi = (await employee("Ravi", "ravi")).data.id, ops = (await employee("Ops", "ops1", "ops")).data.id;
  const ids = []; for (let i = 0; i < 5; i++) ids.push(await add(i));
  const owned = await add(10), lost = await add(11), other = await add(12, { site: "sfmtravels.com" });
  await t.call("PATCH", `/api/leads/${owned}`, { assignedTo: ravi });
  await t.call("PATCH", `/api/leads/${lost}`, { stage: "lost" });
  const before = (await t.call("GET", `/api/leads/distribute?site=${site}`)).data;
  assert.equal(before.unassigned, 5);
  assert.deepEqual(before.staff.map((s) => [s.name, s.open]), [["Asha", 0], ["Ravi", 1]]);

  const share = (shares, cookie) => t.call("POST", "/api/leads/distribute", { site, shares }, cookie);
  assert.equal((await share([{ user: asha, count: 1 }], await t.login("ravi", "staff-password"))).status, 403);
  assert.equal((await share([{ user: ops, count: 1 }])).status, 400, "ops cannot work on leads");
  assert.equal((await share([{ user: asha, count: 1 }, { user: asha, count: 1 }])).status, 400);

  const done = (await share([{ user: asha, count: 3 }, { user: ravi, count: 1 }])).data;
  assert.deepEqual(done, { total: 4, shares: [{ name: "Asha", count: 3 }, { name: "Ravi", count: 1 }] });
  const lead = async (id) => (await t.call("GET", `/api/leads/${id}`)).data;
  assert.deepEqual((await Promise.all(ids.map(lead))).map((l) => l.assignedTo?.name), ["Asha", "Ravi", "Asha", "Asha", undefined]);
  assert.equal((await lead(ids[0])).activities.at(-1).text, "Assigned to Asha");
  assert.equal((await lead(owned)).assignedTo.name, "Ravi");
  assert.equal((await lead(lost)).assignedTo, undefined);
  assert.equal((await lead(other)).assignedTo, undefined);
  assert.equal((await t.call("GET", `/api/leads?unassigned=1&stage=new`)).data.total, 2);
  assert.equal((await share([{ user: ravi, count: 9 }])).data.total, 1, "never more than there are");
});
