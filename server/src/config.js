import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const e = process.env;
if (!e.JWT_SECRET || e.JWT_SECRET.length < 32) throw new Error('JWT_SECRET is missing or too short. Run "npm run setup".');
if (!/^[0-9a-f]{64}$/i.test(e.VAULT_KEY || "")) throw new Error('VAULT_KEY must be 64 hex characters. Run "npm run setup".');
export const config = {
  port: Number(e.PORT) || 4000,
  mongoUrl: e.MONGO_URL || "mongodb://127.0.0.1:27018/sfm_crm?directConnection=true",
  production: e.NODE_ENV === "production",
  bcryptRounds: e.NODE_ENV === "test" ? 4 : 12, // cheap hashing in tests only
  trustProxy: Number(e.TRUST_PROXY) || 0,
  jwtSecret: e.JWT_SECRET,
  vaultKey: Buffer.from(e.VAULT_KEY, "hex"),
  storageDir: e.STORAGE_DIR || fileURLToPath(new URL("../storage", import.meta.url)),
  admin: { email: (e.ADMIN_EMAIL || "").toLowerCase(), password: e.ADMIN_PASSWORD || "" },
  intakeKeys: { "sfmtravels.com": e.INTAKE_KEY_COM || "", "sfmtravels.co.in": e.INTAKE_KEY_COIN || "" },
  whatsapp: {
    verifyToken: e.WHATSAPP_VERIFY_TOKEN || "",
    appSecret: e.WHATSAPP_APP_SECRET || "",
    sites: Object.fromEntries([[e.WHATSAPP_PHONE_ID_IN, "sfmtravels.co.in"], [e.WHATSAPP_PHONE_ID_AE, "sfmtravels.com"]].filter(([id]) => id)),
  },
};
