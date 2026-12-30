import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before } from "node:test";

export async function start(name) {
  const storage = mkdtempSync(path.join(tmpdir(), "sfm-crm-test-"));
  Object.assign(process.env, {
    JWT_SECRET: "t".repeat(40), VAULT_KEY: "ab".repeat(32), STORAGE_DIR: storage, NODE_ENV: "test", ADMIN_EMAIL: "admin@test.local", ADMIN_PASSWORD: "admin-password",
    INTAKE_KEY_COM: "key-com", INTAKE_KEY_COIN: "key-coin", WHATSAPP_APP_SECRET: "wa-secret", WHATSAPP_VERIFY_TOKEN: "wa-verify", WHATSAPP_PHONE_ID_IN: "111", WHATSAPP_PHONE_ID_AE: "222",
  });
  const { default: mongoose } = await import("mongoose");
  const { connect, createApp } = await import("../src/app.js");
  const ctx = { storage };
  before(async () => {
    const base = process.env.TEST_MONGO || "mongodb://127.0.0.1:27018";
    await connect(`${base}/sfm_crm_test_${name}_${process.pid}?directConnection=true`);
    ctx.server = createApp().listen(0);
    await new Promise((r) => ctx.server.once("listening", r));
    ctx.base = `http://127.0.0.1:${ctx.server.address().port}`;
    ctx.admin = await ctx.login("admin@test.local", "admin-password");
  });
  after(async () => {
    ctx.server?.close();
    if (mongoose.connection.name?.startsWith("sfm_crm_test_")) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    rmSync(storage, { recursive: true, force: true });
  });
  ctx.call = async (method, url, body, cookie = ctx.admin, headers = {}) => {
    const raw = body instanceof FormData || typeof body === "string";
    const r = await fetch(ctx.base + url, { method, headers: { cookie: cookie ?? "", ...(body && !raw ? { "content-type": "application/json" } : {}), ...headers }, body: body && !raw ? JSON.stringify(body) : body });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  ctx.login = async (email, password) => (await fetch(ctx.base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) })).headers.get("set-cookie")?.split(";")[0];
  ctx.user = async (role) => {
    await ctx.call("POST", "/api/users", { name: role, email: `${role}@test.local`, role, password: "staff-password" });
    return ctx.login(`${role}@test.local`, "staff-password");
  };
  return ctx;
}
