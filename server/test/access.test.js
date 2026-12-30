import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("access");

test("roles and sessions", async () => {
  assert.equal((await t.call("GET", "/api/leads", null, "")).status, 401);
  const [sales, accounts] = [await t.user("sales"), await t.user("accounts")];
  assert.equal((await t.call("GET", "/api/invoices", null, sales)).status, 403);
  assert.equal((await t.call("GET", "/api/users", null, sales)).status, 403);
  assert.equal((await t.call("GET", "/api/reports", null, sales)).data.finance, undefined);
  assert.equal((await t.call("GET", "/api/invoices", null, accounts)).status, 200);
  assert.equal((await t.call("POST", "/api/leads", { name: "x" }, accounts)).status, 403);
  const u = (await t.call("GET", "/api/users")).data.find((x) => x.role === "sales");
  assert.equal(u.passwordHash, undefined);
  await t.call("PATCH", `/api/users/${u._id}`, { active: false });
  assert.equal((await t.call("GET", "/api/me", null, sales)).status, 401, "a disabled user is signed out at once");
});

test("bad input is rejected, not run", async () => {
  assert.equal((await t.call("POST", "/api/login", { email: { $gt: "" }, password: "x" }, "")).status, 400);
  assert.equal((await t.call("GET", "/api/leads/not-an-id")).status, 404);
  assert.equal((await t.call("GET", "/api/leads?q=(((")).status, 200);
  assert.equal((await t.call("GET", "/api/leads?stage[$ne]=new")).status, 200);
});
