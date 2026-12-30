import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "./config.js";
import { HttpError } from "./auth.js";
import { captureLead } from "./leads.js";

export const intake = Router();
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const Enquiry = z.object({
  id: z.string().max(100).optional(), name: z.string().trim().min(1).max(120), phone: z.string().max(40).default(""), email: z.string().max(200).default(""),
  destination: z.string().max(200).default(""), travelDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
  adults: z.number().int().min(1).max(500).default(1), children: z.number().int().min(0).max(500).default(0), message: z.string().max(4000).default(""),
});

intake.post("/website", rateLimit({ windowMs: 60e3, limit: 120 }), express.json({ limit: "50kb" }), async (req, res) => {
  const given = req.get("x-intake-key") ?? "";
  const site = Object.keys(config.intakeKeys).find((s) => config.intakeKeys[s] && same(given, config.intakeKeys[s]));
  if (!site) throw new HttpError(401, "Unknown intake key");
  const { id, ...data } = Enquiry.parse(req.body);
  const { lead, result } = await captureLead({ ...data, site, source: "website", externalId: id && `web:${site}:${id}` }, site, { inbound: true });
  res.status(result === "created" ? 201 : 200).json({ ref: lead.ref, result });
});

intake.get("/whatsapp", (req, res) => {
  const q = req.query, token = q["hub.verify_token"];
  if (!config.whatsapp.verifyToken || typeof token !== "string" || !same(token, config.whatsapp.verifyToken)) return res.sendStatus(403);
  res.type("text/plain").send(String(q["hub.challenge"] ?? ""));
});

intake.post("/whatsapp", express.raw({ type: "*/*", limit: "3mb" }), async (req, res) => {
  const { appSecret, sites } = config.whatsapp;
  if (!appSecret || !Buffer.isBuffer(req.body)) return res.sendStatus(403);
  if (!same(req.get("x-hub-signature-256") ?? "", "sha256=" + createHmac("sha256", appSecret).update(req.body).digest("hex"))) return res.sendStatus(403);
  let body;
  try { body = JSON.parse(req.body); } catch { return res.sendStatus(400); }
  for (const { value } of (body.entry ?? []).flatMap((x) => x.changes ?? [])) {
    const site = sites[value?.metadata?.phone_number_id];
    if (!site) continue; // a number this CRM is not set up for
    for (const m of value.messages ?? []) {
      const name = value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name || `+${m.from}`;
      try {
        await captureLead({ name: name.slice(0, 120), phone: `+${m.from}`, site, source: "whatsapp", message: (m.text?.body ?? `[${m.type} message]`).slice(0, 4000), externalId: `wa:${m.id}` }, "WhatsApp", { inbound: true });
      } catch (err) { if (!(err instanceof HttpError)) throw err; } // an unusable number: retrying would not help
    }
  }
  res.sendStatus(200);
});
