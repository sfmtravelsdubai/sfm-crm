import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("core");

async function makeLead(name, phone) {
  const { data } = await t.call("POST", "/api/leads", { name, phone, site: "sfmtravels.co.in", source: "phone", destination: "Dubai" });
  return data.lead._id;
}

test("lead to quote to booking to invoice to payment", async () => {
  const id = await makeLead("Kiran", "9876500001");
  assert.equal((await t.call("POST", `/api/leads/${id}/convert`, {})).status, 400, "needs an amount");
  await t.call("POST", `/api/leads/${id}/quotes`, { amount: 10000000, currency: "INR" });
  const tries = await Promise.all([1, 2, 3].map(() => t.call("POST", `/api/leads/${id}/convert`, {})));
  assert.deepEqual(tries.map((r) => r.status).sort(), [201, 409, 409], "converts exactly once");
  const { booking, guest } = tries.find((r) => r.status === 201).data;
  assert.equal((await t.call("GET", `/api/guests/${guest}`)).data.bookings.length, 1);

  const inv = (await t.call("POST", "/api/invoices", { booking, lines: [{ description: "Package", amount: 10000000 }], overseas: true })).data;
  // 1,00,000 + 5% GST = 1,05,000; 2% TCS on that = 2,100
  assert.deepEqual(inv.taxes.map((x) => [x.name, x.amount]), [["IGST", 500000], ["TCS", 210000]]);
  assert.equal(inv.total, 10710000);
  const pay = (amount) => t.call("POST", `/api/invoices/${inv._id}/payments`, { amount, method: "upi" });
  const both = await Promise.all([pay(10710000), pay(10710000)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], "cannot be overpaid");
  assert.equal((await t.call("POST", `/api/invoices/${inv._id}/void`)).status, 409);
  const r = (await t.call("GET", "/api/reports")).data;
  assert.equal(r.finance.money[0].outstanding, 0);
  assert.equal(r.sales.won, 1);
});

test("AED bookings use VAT, not GST or TCS", async () => {
  const id = await makeLead("Layla", "+971501234567");
  const { booking } = (await t.call("POST", `/api/leads/${id}/convert`, { amount: 100000, currency: "AED" })).data;
  const inv = (await t.call("POST", "/api/invoices", { booking, lines: [{ description: "Tour", amount: 100000 }], overseas: true })).data;
  assert.deepEqual(inv.taxes.map((x) => x.name), ["VAT"]);
  assert.equal(inv.total, 105000);
});
