import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../", import.meta.url);
const target = new URL(".env", dir);
if (existsSync(target)) {
  console.log("server/.env already exists, so nothing was changed.");
} else {
  const hex = (n) => randomBytes(n).toString("hex");
  const values = { JWT_SECRET: hex(32), VAULT_KEY: hex(32), ADMIN_PASSWORD: hex(8), INTAKE_KEY_COM: hex(24), INTAKE_KEY_COIN: hex(24), WHATSAPP_VERIFY_TOKEN: hex(16) };
  let text = readFileSync(new URL(".env.example", dir), "utf8");
  for (const [k, v] of Object.entries(values)) text = text.replace(new RegExp(`^${k}=$`, "m"), `${k}=${v}`);
  writeFileSync(target, text, { mode: 0o600 });
  console.log("Created server/.env. Your first login is ADMIN_EMAIL and ADMIN_PASSWORD in that file.");
}
