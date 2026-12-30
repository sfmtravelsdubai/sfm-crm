import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { api } from "./api.js";
import { hash } from "./auth.js";
import { config } from "./config.js";
import { intake } from "./intake.js";
import { User } from "./models.js";

export async function connect(url = config.mongoUrl) {
  await mongoose.connect(url, { serverSelectionTimeoutMS: 8000 });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init())); // unique indexes must exist before the first write
  if (!(await User.exists({}))) {
    if (!config.admin.email || config.admin.password.length < 10) throw new Error("Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 10 characters");
    await User.create({ name: "Admin", email: config.admin.email, role: "admin", passwordHash: await hash(config.admin.password) });
  }
}

export function createApp() {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.use(helmet({ contentSecurityPolicy: { directives: { "upgrade-insecure-requests": config.production ? [] : null } } }), cookieParser());
  app.get("/api/health", (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ ok: mongoose.connection.readyState === 1 }));
  app.use("/api/intake", intake); // before the JSON parser: WhatsApp signatures cover the raw body
  app.use("/api", api);
  const dist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get("/{*path}", (_req, res) => res.sendFile("index.html", { root: dist }));
  }
  app.use((err, _req, res, _next) => {
    if (err instanceof ZodError) return res.status(400).json({ error: err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") });
    const status = err.status ?? (err.name === "MulterError" ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? "Something went wrong" : err.message });
  });
  return app;
}
