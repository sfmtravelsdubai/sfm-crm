import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("office");
const add = async (name, phone, extra) => (await t.call("POST", "/api/leads", { name, phone, site: "sfmtravels.co.in", source: "phone", ...extra })).data.lead._id;

test("board keeps old open leads, counts every column and filters", async () => {
  const old = await add("Old Lead", "9876500000");
  const { Lead } = await import("../src/models.js");
  await Lead.insertMany(Array.from({ length: 120 }, (_, i) => ({ ref: `X${i}`, name: `Bulk ${i}`, phone: "", email: `b${i}@x.y`, source: "import", site: "sfmtravels.com", stage: "lost" })));
  const col = (r, s) => r.data.columns.find((c) => c.stage === s);
  const all = await t.call("GET", "/api/leads/board");
  assert.equal(col(all, "new").items[0]._id, old);
  assert.equal(col(all, "lost").total, 120);
  assert.equal(col(all, "lost").items.length, 50);
  const count = async (q) => (await t.call("GET", `/api/leads/board?${q}`)).data.columns.reduce((a, c) => a + c.total, 0);
  assert.equal(await count("due=1"), 0);
  assert.equal(await count("mine=1"), 0);
  const me = (await t.call("GET", "/api/me")).data.id;
  await t.call("PATCH", `/api/leads/${old}`, { nextFollowUp: "2020-01-01", assignedTo: me });
  assert.equal(await count("due=1"), 1);
  assert.equal(await count("mine=1"), 1);
});

test("editing contacts checks the phone number", async () => {
  const id = await add("Edit Me", "9876500011");
  assert.equal((await t.call("PATCH", `/api/leads/${id}`, { phone: "12" })).status, 400);
  assert.equal((await t.call("PATCH", `/api/leads/${id}`, { phone: "" })).status, 400, "no contact left");
  assert.equal((await t.call("PATCH", `/api/leads/${id}`, { phone: "98765 00012" })).data.phone, "+919876500012");
  const guest = async (lead) => (await t.call("POST", `/api/leads/${lead}/convert`, { amount: 100, currency: "INR" })).data.guest;
  const a = await guest(id), b = await guest(await add("Other", "9876500013"));
  assert.equal((await t.call("PATCH", `/api/guests/${a}`, { phone: "+919876500013" })).status, 409);
  assert.equal((await t.call("PATCH", `/api/guests/${b}`, { phone: "+971501234567" })).data.phone, "+971501234567");
});

test("CGST + SGST, and a wrong payment can be reversed once", async () => {
  const { booking } = (await t.call("POST", `/api/leads/${await add("Payer", "9876500021")}/convert`, { amount: 100000, currency: "INR" })).data;
  const inv = (await t.call("POST", "/api/invoices", { booking, lines: [{ description: "A", amount: 60000 }, { description: "B", amount: 40000 }], sameState: true })).data;
  assert.deepEqual(inv.taxes.map((x) => [x.name, x.rate, x.amount]), [["CGST", 2.5, 2500], ["SGST", 2.5, 2500]]);
  assert.equal(inv.total, 105000);
  const paid = (await t.call("POST", `/api/invoices/${inv._id}/payments`, { amount: 105000, method: "cash" })).data;
  const undo = (cookie) => t.call("POST", `/api/invoices/${inv._id}/payments/${paid.payments[0]._id}/reverse`, { reason: "typo" }, cookie);
  assert.equal((await undo(await t.user("accounts"))).status, 403);
  assert.deepEqual((await Promise.all([undo(), undo()])).map((r) => r.status).sort(), [200, 409]);
  const after = (await t.call("GET", `/api/invoices/${inv._id}`)).data;
  assert.equal(after.paid, 0);
  assert.equal(after.payments.length, 1);
  assert.equal((await t.call("POST", `/api/invoices/${inv._id}/payments`, { amount: 105000, method: "upi" })).status, 201);
  assert.equal((await t.call("GET", `/api/bookings/${booking}`)).data.invoices.length, 1);
});

test("exports are role-checked and cannot carry formulas", async () => {
  await add('=HYPERLINK("http://x")', "9876500031");
  const csv = (await t.call("GET", "/api/leads/export.csv")).data;
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.ok(csv.includes(",+919876500031,"));
  assert.match((await t.call("GET", "/api/invoices/export.csv")).data, /CGST,SGST,IGST/);
  assert.equal((await t.call("GET", "/api/invoices/export.csv", null, await t.user("sales"))).status, 403);
});

test("money owed is reported however old the invoice is", async () => {
  const { booking } = (await t.call("POST", `/api/leads/${await add("Late Payer", "9876500041")}/convert`, { amount: 100000, currency: "AED" })).data;
  const make = async (dueDate) => (await t.call("POST", "/api/invoices", { booking, lines: [{ description: "A", amount: 100000 }], dueDate })).data;
  const old = await make("2020-01-01"), later = await make("2999-01-01"), open = await make(""), gone = await make("2020-01-01");
  await t.call("POST", `/api/invoices/${gone._id}/void`);
  await t.call("POST", `/api/invoices/${old._id}/payments`, { amount: 5000, method: "cash" });
  const { Invoice } = await import("../src/models.js");
  await Invoice.collection.updateOne({ number: old.number }, { $set: { createdAt: new Date("2020-01-01") } });
  const { finance } = (await t.call("GET", "/api/reports?days=30")).data;
  const aed = finance.receivables.find((x) => x._id === "AED");
  assert.deepEqual([aed.n, aed.amount, aed.overdue], [3, 100000 + later.total + open.total, 100000]);
  assert.deepEqual(finance.overdue.map((i) => [i.number, i.left]), [[old.number, 100000]]);
  assert.equal((await t.call("GET", `/api/bookings/${booking}`)).data.invoices[0].subtotal, 100000);
});
