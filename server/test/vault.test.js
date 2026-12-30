import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { start } from "./helper.js";
const t = await start("vault");

async function makeLead(name, phone) {
  const { data } = await t.call("POST", "/api/leads", { name, phone, site: "sfmtravels.co.in", source: "phone", destination: "Dubai" });
  return data.lead._id;
}

test("vault encrypts files and links are signed and expire", async () => {
  const id = await makeLead("Doc Owner", "9876500002");
  const { guest } = (await t.call("POST", `/api/leads/${id}/convert`, { amount: 100, currency: "INR" })).data;
  const send = (bytes, type) => { const f = new FormData(); f.append("kind", "passport"); f.append("file", new Blob([bytes], { type }), "p.pdf"); return t.call("POST", `/api/guests/${guest}/documents`, f); };
  assert.equal((await send("<script>", "application/pdf")).status, 400);
  const doc = (await send("%PDF-1.4 TOP SECRET", "application/pdf")).data.id;
  const [stored] = readdirSync(t.storage);
  assert.ok(!readFileSync(path.join(t.storage, stored)).includes("SECRET"));
  const { url } = (await t.call("POST", `/api/documents/${doc}/link`)).data;
  assert.match((await t.call("GET", url, null, "")).data, /TOP SECRET/);
  assert.equal((await t.call("GET", url.replace(/exp=\d+/, "exp=9999999999"), null, "")).status, 403);
  const { signUrl } = await import("../src/vault.js");
  assert.equal((await t.call("GET", signUrl(doc, -1), null, "")).status, 403);
  assert.equal((await t.call("DELETE", `/api/documents/${doc}`)).status, 200);
  assert.equal(readdirSync(t.storage).length, 0);
});
