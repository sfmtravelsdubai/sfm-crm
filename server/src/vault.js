import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

export const TYPES = { "application/pdf": "%PDF", "image/jpeg": "\xff\xd8\xff", "image/png": "\x89PNG" };
export const looksLike = (mime, buf) => !!TYPES[mime] && buf.subarray(0, 4).toString("latin1").startsWith(TYPES[mime]);
const file = (key) => path.join(config.storageDir, key);

// File layout: 12-byte IV, 16-byte tag, ciphertext. The key name is authenticated, so files cannot be swapped on disk.
export async function putFile(buf) {
  const key = randomUUID(), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", config.vaultKey, iv).setAAD(Buffer.from(key));
  const body = Buffer.concat([c.update(buf), c.final()]);
  await mkdir(config.storageDir, { recursive: true, mode: 0o700 });
  await writeFile(file(key), Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
  return key;
}
export async function getFile(key) {
  const b = await readFile(file(key));
  const d = createDecipheriv("aes-256-gcm", config.vaultKey, b.subarray(0, 12)).setAAD(Buffer.from(key)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
export const removeFile = (key) => unlink(file(key)).catch((e) => { if (e.code !== "ENOENT") throw e; });

const mac = (id, exp) => createHmac("sha256", config.jwtSecret).update(`vault:${id}:${exp}`).digest();
export function signUrl(id, seconds = 300) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  return `/api/vault/${id}?exp=${exp}&sig=${mac(id, exp).toString("hex")}`;
}
export function checkUrl(id, exp, sig) {
  if (!/^\d+$/.test(exp ?? "") || !/^[0-9a-f]{64}$/.test(sig ?? "") || Number(exp) < Date.now() / 1000) return false;
  return timingSafeEqual(mac(id, exp), Buffer.from(sig, "hex"));
}
