import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("ownership");
const site = "sfmtravels.co.in";
const add = async (name, phone, cookie) => (await t.call("POST", "/api/leads", { name, phone, site, source: "phone" }, cookie)).data;
const employee = async (name) => {
  const { id } = (await t.call("POST", "/api/users", { name, email: name, role: "sales", password: "staff-password" })).data;
  return { id, cookie: await t.login(name, "staff-password") };
};

test("employees only see and change their own leads", async () => {
  const asha = await employee("asha"), ravi = await employee("ravi");
  const mine = (await add("Mine", "9876520001", asha.cookie)).lead, his = (await add("His", "9876520002", ravi.cookie)).lead, nobody = (await add("Nobody", "9876520003")).lead;
  assert.equal(mine.assignedTo, asha.id, "a lead belongs to the employee who adds it");
  assert.equal(nobody.assignedTo, undefined, "a lead an admin adds waits to be distributed");
  const get = async (url, cookie = asha.cookie) => (await t.call("GET", url, null, cookie)).data;

  for (const q of ["", "?unassigned=1", "?mine=1", "?q=98765", `?assignedTo=${ravi.id}`]) assert.deepEqual((await get(`/api/leads${q}`)).items.map((l) => l.name), ["Mine"], q);
  assert.equal((await get("/api/leads/board?unassigned=1")).columns.reduce((a, c) => a + c.total, 0), 1);
  const csv = await get("/api/leads/export.csv");
  assert.ok(csv.includes("Mine") && !csv.includes("His") && !csv.includes("Nobody"));
  assert.equal((await get("/api/leads", t.admin)).total, 3);

  for (const id of [his._id, nobody._id]) for (const [method, path, body] of [["GET", ""], ["PATCH", "", { name: "x" }], ["PATCH", "", { assignedTo: asha.id }], ["POST", "/notes", { text: "x" }], ["POST", "/quotes", { amount: 100, currency: "INR" }], ["POST", "/convert", { amount: 100, currency: "INR" }]])
    assert.equal((await t.call(method, `/api/leads/${id}${path}`, body, asha.cookie)).status, 404, `${method} ${path}`);
  assert.equal((await t.call("PATCH", `/api/leads/${mine._id}`, { assignedTo: ravi.id }, asha.cookie)).status, 403);
  assert.equal((await t.call("PATCH", `/api/leads/${mine._id}`, { stage: "contacted" }, asha.cookie)).status, 200);

  for (const id of [mine._id, his._id]) await t.call("PATCH", `/api/leads/${id}`, { nextFollowUp: "2020-01-01" });
  await t.call("POST", "/api/intake/website", { name: "His", phone: "9876520002" }, "", { "x-intake-key": "key-coin" });
  const { sales } = await get("/api/reports");
  assert.deepEqual([sales.total, sales.followUps.map((l) => l.name), sales.waiting.length], [1, ["Mine"], 0]);
  assert.equal((await get("/api/reports", t.admin)).sales.total, 3);

  assert.deepEqual(await add("His again", "9876520002", asha.cookie), { lead: null, result: "merged", handledBy: "ravi" }, "a colleague's lead is not revealed");
  const claimed = await add("Nobody", "9876520003", asha.cookie);
  assert.deepEqual([claimed.result, claimed.lead.assignedTo], ["merged", asha.id], "an unassigned lead goes to whoever is talking to the customer");

  const form = new FormData();
  form.append("site", site);
  form.append("file", new Blob(["Name,Phone\nSheet,9876520009\nHis,9876520002\n"]), "l.csv");
  await t.call("POST", "/api/leads/import", form, asha.cookie);
  assert.equal((await get("/api/leads?q=Sheet")).total, 1);
  assert.equal((await get("/api/leads", ravi.cookie)).total, 1);
  assert.equal((await t.call("POST", `/api/leads/${mine._id}/convert`, { amount: 100, currency: "INR" }, asha.cookie)).status, 201);
});
