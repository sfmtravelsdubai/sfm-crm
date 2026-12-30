import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("intake");

test("website form: key decides the site, retries and repeats do not duplicate", async () => {
  const send = (body, key) => t.call("POST", "/api/intake/website", body, "", { "x-intake-key": key });
  assert.equal((await send({ name: "A", phone: "9876543210" }, "wrong")).status, 401);
  assert.equal((await send({ name: "A", phone: "9876543210" }, "")).status, 401);
  const a = await send({ id: "E1", name: "Asha", phone: "98765 43210" }, "key-coin");
  assert.equal(a.status, 201);
  assert.equal((await send({ id: "E1", name: "Asha", phone: "98765 43210" }, "key-coin")).data.result, "duplicate");
  assert.equal((await send({ id: "E2", name: "Asha", phone: "+919876543210" }, "key-com")).data.result, "merged");
  assert.equal((await send({ name: "No contact" }, "key-com")).status, 400);
  const { data } = await t.call("GET", "/api/leads?q=Asha");
  assert.equal(data.total, 1);
  assert.equal(data.items[0].phone, "+919876543210");
  assert.equal(data.items[0].site, "sfmtravels.co.in");
});

test("two copies of one enquiry at the same moment make one lead", async () => {
  const send = () => t.call("POST", "/api/intake/website", { id: "RACE", name: "Racer", phone: "0501234567" }, "", { "x-intake-key": "key-com" });
  assert.ok((await Promise.all([send(), send(), send()])).every((r) => r.status < 300));
  assert.equal((await t.call("GET", "/api/leads?q=Racer")).data.total, 1);
});

test("whatsapp: signature required, number decides the site", async () => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "222" }, contacts: [{ wa_id: "971501112233", profile: { name: "Omar" } }], messages: [{ id: "m1", from: "971501112233", type: "text", text: { body: "Desert safari?" } }] } }] }] });
  const sig = "sha256=" + createHmac("sha256", "wa-secret").update(body).digest("hex");
  assert.equal((await t.call("POST", "/api/intake/whatsapp", body, "", { "x-hub-signature-256": "sha256=bad" })).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await t.call("POST", "/api/intake/whatsapp", body, "", { "x-hub-signature-256": sig, "content-type": "application/json" })).status, 200);
  const { data } = await t.call("GET", "/api/leads?q=Omar");
  assert.equal(data.total, 1);
  assert.equal(data.items[0].site, "sfmtravels.com");
  assert.equal((await t.call("GET", "/api/intake/whatsapp?hub.verify_token=wa-verify&hub.challenge=42", null, "")).data, 42);
  assert.equal((await t.call("GET", "/api/intake/whatsapp?hub.verify_token=no&hub.challenge=42", null, "")).status, 403);
});

test("csv import reports bad rows and keeps the good ones", async () => {
  const form = new FormData();
  form.append("site", "sfmtravels.co.in");
  form.append("file", new Blob(["Full Name,Mobile No,Pax,Travel Date\nRavi,9812345678,3,2027-02-01\n,9812345679,1,\nBad,12,1,\nMeera,919811111111,2,03/04/2027\n"]), "leads.csv");
  const { data } = await t.call("POST", "/api/leads/import", form);
  assert.equal(data.created, 2);
  assert.deepEqual(data.skipped.map((s) => s.row), [3, 4]);
  const meera = (await t.call("GET", "/api/leads?q=Meera")).data.items[0];
  assert.equal(meera.phone, "+919811111111");
  assert.equal(meera.travelDate, "");
});

test("a customer who writes again is shown as waiting until someone answers", async () => {
  const send = (body) => t.call("POST", "/api/intake/website", { name: "Wait", phone: "9876511111", ...body }, "", { "x-intake-key": "key-coin" });
  const waiting = async () => (await t.call("GET", "/api/reports")).data.sales.waiting.filter((l) => l.name === "Wait").length;
  await send({});
  const id = (await t.call("GET", "/api/leads?q=Wait")).data.items[0]._id;
  const lead = async () => (await t.call("GET", `/api/leads/${id}`)).data;
  const first = (await lead()).waitingSince;
  assert.ok(first);
  await send({ destination: "Bali", email: "Wait@X.com", travelDate: "2027-03-01", message: "Any offers?" });
  let l = await lead();
  assert.equal(l.waitingSince, first, "keeps the first unanswered time");
  assert.deepEqual([l.destination, l.email, l.travelDate], ["Bali", "wait@x.com", "2027-03-01"], "blanks are filled in");
  await t.call("POST", `/api/leads/${id}/notes`, { text: "internal" });
  assert.equal(await waiting(), 1, "an internal note is not an answer");
  await t.call("POST", `/api/leads/${id}/notes`, { text: "rang", type: "call" });
  assert.equal(await waiting(), 0);
  await send({ destination: "Paris" });
  l = await lead();
  assert.equal(l.destination, "Bali", "existing details are not overwritten");
  assert.match(l.activities.at(-1).text, /Paris/);
  assert.equal(await waiting(), 1);
  await t.call("PATCH", `/api/leads/${id}`, { answered: true });
  assert.equal(await waiting(), 0);
});
