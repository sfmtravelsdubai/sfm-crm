import express, { Router } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { z } from "zod";
import { HttpError, allow, changePassword, hash, login, loginLimiter, logout, requireUser } from "./auth.js";
import { addPayment, createInvoice, reversePayment } from "./billing.js";
import { sendCsv } from "./csv.js";
import { importLeads } from "./importer.js";
import { captureLead, convertLead, distributeLeads, distribution, normalisePhone } from "./leads.js";
import { Audit, BOOKING_STATUSES, Booking, CURRENCIES, DOC_KINDS, Doc, Guest, Invoice, Lead, OPEN_STAGES, ROLES, SITES, STAGES, Settings, User, getSettings, today } from "./models.js";
import { reports } from "./reports.js";
import { TYPES, checkUrl, getFile, looksLike, putFile, removeFile, signUrl } from "./vault.js";

export const api = Router();
api.use(express.json({ limit: "200kb" }));
api.param("id", (_req, _res, next, id) => next(mongoose.isObjectIdOrHexString(id) ? undefined : new HttpError(404, "Not found")));

const text = (max) => z.string().trim().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date").or(z.literal(""));
const amount = z.number().int().min(0).max(1e13);
const positive = amount.min(1);
const id = z.string().refine((v) => mongoose.isObjectIdOrHexString(v), "Invalid id");
const page = (req) => ({ skip: (Math.max(1, parseInt(req.query.page, 10) || 1) - 1) * 100, limit: 100 });
const rx = (q) => new RegExp(String(q).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
const search = (q, fields) => (q ? { $or: fields.map((f) => ({ [f]: rx(q) })) } : {});
const pick = (req, ...keys) => Object.fromEntries(keys.filter((k) => typeof req.query[k] === "string" && req.query[k]).map((k) => [k, req.query[k]]));
const found = (d) => { if (!d) throw new HttpError(404, "Not found"); return d; };
const audit = (req, action, target) => Audit.create({ user: req.user.email, action, target });
const amountText = (minor, currency) => `${currency} ${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
const validPhone = (raw, site) => { const p = normalisePhone(raw, site); if (raw && !p) throw new HttpError(400, "Enter a valid phone number, with its country code"); return p; };
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }).single("file");

api.post("/login", loginLimiter, login);
api.post("/logout", logout);

// Signed link: works without a login, for one document, for five minutes.
api.get("/vault/:id", async (req, res) => {
  if (!checkUrl(req.params.id, req.query.exp, req.query.sig)) throw new HttpError(403, "This link has expired. Open the document again from the CRM.");
  const d = found(await Doc.findById(req.params.id).select("+storageKey"));
  const buf = await getFile(d.storageKey);
  res.set({ "Content-Type": d.mime, "Cache-Control": "private, no-store", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(d.name)}` }).send(buf);
});

api.use(requireUser);
api.get("/me", (req, res) => res.json({ id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role }));
api.post("/me/password", loginLimiter, changePassword);
api.get("/staff", async (_req, res) => res.json(await User.find({ active: true }).select("name role").sort("name")));

/* ---- Leads ---- */
const sales = allow("sales");
const LeadFields = z.object({
  name: text(120).min(1), phone: text(40), email: text(200), site: z.enum(SITES), destination: text(200), travelDate: date,
  adults: z.number().int().min(1).max(500), children: z.number().int().min(0).max(500), message: text(4000),
});
// Only an admin sees every lead. Everyone else gets their own; any other lead looks like it does not exist.
const own = (req) => (req.user.role === "admin" ? {} : { assignedTo: req.user._id });
const owner = (req) => (req.user.role === "admin" ? undefined : req.user._id);
const leadFilter = (req) => ({
  ...pick(req, "stage", "source", "site"), ...search(req.query.q, ["name", "phone", "email", "ref", "destination"]),
  ...(req.query.mine === "1" ? { assignedTo: req.user._id } : {}),
  ...(req.query.unassigned === "1" ? { assignedTo: null } : {}),
  ...(req.query.due === "1" ? { stage: mongoose.trusted({ $in: OPEN_STAGES }), nextFollowUp: mongoose.trusted({ $gt: "", $lte: today() }) } : {}),
  ...own(req), // last, so no filter above can widen it
});
// Each column is loaded separately, so old open leads never drop off the board behind newer ones.
api.get("/leads/board", async (req, res) => {
  const f = leadFilter(req), limit = Math.min(500, Math.max(50, parseInt(req.query.limit, 10) || 50));
  res.json({ today: today(), columns: await Promise.all(STAGES.map(async (stage) => {
    const q = { $and: [f, { stage }] };
    const [items, total] = await Promise.all([Lead.find(q).select("-activities -message").sort("-createdAt").limit(limit).populate("assignedTo", "name"), Lead.countDocuments(q)]);
    return { stage, items, total };
  })) });
});
api.get("/leads/export.csv", sales, async (req, res) => {
  const items = await Lead.find(leadFilter(req)).sort("-createdAt").limit(20000).populate("assignedTo", "name").lean();
  await audit(req, "export leads", `${items.length} rows`);
  sendCsv(res, `leads-${today()}.csv`, ["Reference", "Created", "Name", "Phone", "Email", "Website", "Source", "Stage", "Destination", "Travel date", "Adults", "Children", "Follow-up", "Assigned to", "Last quote", "Currency"],
    items.map((l) => { const q = l.quotes.at(-1); return [l.ref, l.createdAt.toISOString().slice(0, 10), l.name, l.phone, l.email, l.site, l.source, l.stage, l.destination, l.travelDate, l.adults, l.children, l.nextFollowUp, l.assignedTo?.name, q && (q.amount / 100).toFixed(2), q?.currency]; }));
});
api.get("/leads", async (req, res) => {
  const f = leadFilter(req);
  const { skip, limit } = page(req);
  const [items, total] = await Promise.all([
    Lead.find(f).select("-activities -message").sort("-createdAt").skip(skip).limit(limit).populate("assignedTo", "name"),
    Lead.countDocuments(f),
  ]);
  res.json({ items, total });
});
api.post("/leads", sales, async (req, res) => {
  const d = LeadFields.partial().required({ name: true, site: true }).extend({ source: z.enum(["phone", "walk-in", "referral", "whatsapp"]) }).parse(req.body);
  const { lead, result } = await captureLead(d, req.user.name, { owner: owner(req) });
  if (owner(req) && !lead.assignedTo?.equals(req.user._id)) {
    const handler = await User.findById(lead.assignedTo).select("name");
    return res.json({ lead: null, result, handledBy: handler?.name ?? "someone else" });
  }
  res.status(result === "created" ? 201 : 200).json({ lead, result });
});
api.post("/leads/import", sales, upload, async (req, res) => {
  const site = z.enum(SITES).parse(req.body?.site);
  if (!req.file) throw new HttpError(400, "Choose a file");
  const out = await importLeads(req.file, site, req.user.name, owner(req));
  await audit(req, "import leads", `${out.created} created, ${out.merged} merged`);
  res.json(out);
});
api.get("/leads/distribute", allow(), async (req, res) => res.json(await distribution(z.enum(SITES).optional().parse(req.query.site || undefined))));
api.post("/leads/distribute", allow(), async (req, res) => {
  const d = z.object({ site: z.enum(SITES).optional(), shares: z.array(z.object({ user: id, count: z.number().int().min(1).max(5000) })).min(1).max(200) }).parse(req.body);
  const out = await distributeLeads(d.shares, d.site, req.user.name);
  await audit(req, "distribute leads", out.map((x) => `${x.name}: ${x.count}`).join(", "));
  res.json({ total: out.reduce((a, x) => a + x.count, 0), shares: out });
});
api.get("/leads/:id", async (req, res) => res.json(found(await Lead.findOne({ _id: req.params.id, ...own(req) }).populate("assignedTo", "name").populate("booking", "ref"))));
api.patch("/leads/:id", sales, async (req, res) => {
  const d = LeadFields.omit({ site: true }).partial().extend({
    stage: z.enum(STAGES.filter((s) => s !== "won")).optional(), lostReason: text(300).optional(), nextFollowUp: date.optional(), assignedTo: id.nullable().optional(), answered: z.literal(true).optional(),
  }).parse(req.body);
  const lead = found(await Lead.findOne({ _id: req.params.id, ...own(req) }));
  if (d.phone !== undefined) d.phone = validPhone(d.phone, lead.site);
  if (d.email) d.email = d.email.toLowerCase();
  if (!(d.phone ?? lead.phone) && !(d.email ?? lead.email)) throw new HttpError(400, "Keep a phone number or an email");
  if (lead.booking && d.stage) throw new HttpError(409, "A converted lead stays won");
  if (d.stage && d.stage !== lead.stage) lead.activities.push({ type: "stage", text: `${lead.stage} → ${d.stage}${d.lostReason ? `: ${d.lostReason}` : ""}`, by: req.user.name });
  if (d.assignedTo !== undefined && String(d.assignedTo ?? "") !== String(lead.assignedTo ?? "")) {
    if (req.user.role !== "admin") throw new HttpError(403, "Only an admin can reassign a lead");
    const to = d.assignedTo && found(await User.findById(d.assignedTo));
    lead.activities.push({ type: "assigned", text: to ? `Assigned to ${to.name}` : "Assigned to nobody", by: req.user.name });
  }
  const { answered, ...changes } = d;
  if (answered || (d.stage && d.stage !== lead.stage)) lead.waitingSince = undefined;
  res.json(await lead.set(changes).save());
});
api.post("/leads/:id/notes", sales, async (req, res) => {
  const d = z.object({ text: text(4000).min(1), type: z.enum(["note", "call", "whatsapp", "email"]).default("note") }).parse(req.body);
  res.json(found(await Lead.findOneAndUpdate({ _id: req.params.id, ...own(req) }, { $push: { activities: { ...d, by: req.user.name } }, ...(d.type === "note" ? {} : { $unset: { waitingSince: 1 } }) }, { returnDocument: "after" })));
});
api.post("/leads/:id/quotes", sales, async (req, res) => {
  const d = z.object({ amount: positive, currency: z.enum(CURRENCIES), details: text(4000).default("") }).parse(req.body);
  const lead = found(await Lead.findOne({ _id: req.params.id, ...own(req) }));
  if (lead.booking) throw new HttpError(409, "This lead is already converted");
  lead.quotes.push({ ...d, by: req.user.name });
  lead.stage = "quoted";
  lead.waitingSince = undefined;
  lead.activities.push({ type: "quote", text: `Quoted ${d.currency} ${(d.amount / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`, by: req.user.name });
  res.status(201).json(await lead.save());
});
api.post("/leads/:id/convert", sales, async (req, res) => {
  const d = z.object({ amount: positive.optional(), currency: z.enum(CURRENCIES).optional(), title: text(200).optional(), startDate: date.optional(), endDate: date.optional() }).parse(req.body ?? {});
  res.status(201).json(await convertLead(req.params.id, d, req.user.name, own(req)));
});

/* ---- Guests ---- */
const desk = allow("sales", "ops");
const GuestFields = z.object({
  name: text(120).min(1), phone: text(40), email: text(200), nationality: text(80), notes: text(4000),
  family: z.array(z.object({ _id: id.optional(), name: text(120).min(1), relation: text(60).default(""), dob: date.default(""), passportExpiry: date.default("") })).max(50),
}).partial();
api.get("/guests", async (req, res) => {
  const { skip, limit } = page(req), f = search(req.query.q, ["name", "phone", "email", "family.name"]);
  const [items, total] = await Promise.all([
    Guest.find(f).sort("-createdAt").skip(skip).limit(limit), Guest.countDocuments(f)]);
  res.json({ items, total });
});
api.get("/guests/:id", async (req, res) => {
  const g = req.params.id, role = req.user.role;
  const [guest, bookings, invoices, docs] = await Promise.all([
    Guest.findById(g), Booking.find({ guest: g }).sort("-startDate"),
    ["admin", "accounts"].includes(role) ? Invoice.find({ guest: g }).sort("-createdAt") : [],
    role === "accounts" ? [] : Doc.find({ guest: g }).sort("-createdAt")]);
  res.json({ guest: found(guest), bookings, invoices, docs });
});
api.patch("/guests/:id", desk, async (req, res) => {
  const d = GuestFields.parse(req.body);
  if (d.phone !== undefined) d.phone = validPhone(d.phone);
  try { res.json(found(await Guest.findByIdAndUpdate(req.params.id, d, { returnDocument: "after" }))); } catch (err) {
    throw err.code === 11000 ? new HttpError(409, "Another guest already has this phone number") : err;
  }
});

/* ---- Document vault ---- */
api.post("/guests/:id/documents", desk, upload, async (req, res) => {
  const d = z.object({ kind: z.enum(DOC_KINDS), expiresOn: date.default("") }).parse(req.body);
  if (!req.file) throw new HttpError(400, "Choose a file");
  if (!TYPES[req.file.mimetype] || !looksLike(req.file.mimetype, req.file.buffer)) throw new HttpError(400, "Only PDF, JPG and PNG files are accepted");
  found(await Guest.exists({ _id: req.params.id }));
  const storageKey = await putFile(req.file.buffer);
  try {
    const doc = await Doc.create({ ...d, guest: req.params.id, name: Buffer.from(req.file.originalname, "latin1").toString("utf8").slice(0, 200), mime: req.file.mimetype, size: req.file.size, storageKey, uploadedBy: req.user.name });
    await audit(req, "upload document", `${doc.kind}: ${doc.name}`);
    res.status(201).json({ id: doc.id });
  } catch (err) { await removeFile(storageKey); throw err; }
});
api.post("/documents/:id/link", desk, async (req, res) => {
  const d = found(await Doc.findById(req.params.id));
  await audit(req, "open document", `${d.kind}: ${d.name}`);
  res.json({ url: signUrl(d.id) });
});
api.delete("/documents/:id", desk, async (req, res) => {
  const d = found(await Doc.findById(req.params.id).select("+storageKey"));
  await audit(req, "delete document", `${d.kind}: ${d.name}`);
  await d.deleteOne();
  await removeFile(d.storageKey);
  res.json({ ok: true });
});

/* ---- Bookings ---- */
api.get("/bookings", async (req, res) => {
  const f = { ...pick(req, "status", "site"), ...search(req.query.q, ["ref", "title", "destination"]) }, { skip, limit } = page(req);
  const [items, total] = await Promise.all([
    Booking.find(f).sort("-createdAt").skip(skip).limit(limit).populate("guest", "name phone"), Booking.countDocuments(f)]);
  res.json({ items, total });
});
api.get("/bookings/:id", async (req, res) => {
  const b = found(await Booking.findById(req.params.id).populate("guest", "name phone").lean());
  if (["admin", "accounts"].includes(req.user.role)) b.invoices = await Invoice.find({ booking: b._id }).select("number subtotal total paid currency voidedAt").sort("createdAt");
  res.json(b);
});
api.patch("/bookings/:id", desk, async (req, res) => {
  const d = z.object({
    title: text(200).min(1), destination: text(200), startDate: date, endDate: date, status: z.enum(BOOKING_STATUSES), notes: text(4000),
    itinerary: z.array(z.object({ _id: id.optional(), date, text: text(1000) })).max(100),
  }).partial().parse(req.body);
  const b = found(await Booking.findById(req.params.id)).set(d);
  if (b.startDate && b.endDate && b.endDate < b.startDate) throw new HttpError(400, "The end date is before the start date");
  res.json(await b.save());
});

/* ---- Accounts ---- */
const accounts = allow("accounts");
api.get("/invoices", accounts, async (req, res) => {
  const f = { ...pick(req, "currency"), ...search(req.query.q, ["number", "billTo"]) }, { skip, limit } = page(req);
  const [items, total] = await Promise.all([
    Invoice.find(f).sort("-createdAt").skip(skip).limit(limit).populate("booking", "ref title"), Invoice.countDocuments(f)]);
  res.json({ items, total });
});
api.get("/invoices/export.csv", accounts, async (req, res) => {
  const f = { ...pick(req, "currency"), ...search(req.query.q, ["number", "billTo"]) };
  const items = await Invoice.find(f).sort("-createdAt").limit(20000).populate("booking", "ref").lean();
  const n = (v) => (v / 100).toFixed(2), tax = (i, name) => n(i.taxes.filter((t) => t.name === name).reduce((a, t) => a + t.amount, 0));
  await audit(req, "export invoices", `${items.length} rows`);
  sendCsv(res, `invoices-${today()}.csv`, ["Invoice", "Date", "Due", "Guest", "Booking", "Currency", "Subtotal", "CGST", "SGST", "IGST", "TCS", "VAT", "Total", "Paid", "Balance", "Status"],
    items.map((i) => [i.number, i.createdAt.toISOString().slice(0, 10), i.dueDate, i.billTo, i.booking?.ref, i.currency, n(i.subtotal), ...["CGST", "SGST", "IGST", "TCS", "VAT"].map((t) => tax(i, t)), n(i.total), n(i.paid), i.voidedAt ? "0.00" : n(i.total - i.paid), i.voidedAt ? "void" : i.paid >= i.total ? "paid" : i.paid ? "part-paid" : "unpaid"]));
});
api.post("/invoices", accounts, async (req, res) => {
  const d = z.object({ booking: id, lines: z.array(z.object({ description: text(300).min(1), amount: positive })).min(1).max(50), overseas: z.boolean().default(false), sameState: z.boolean().default(false), taxable: z.boolean().default(true), dueDate: date.default("") }).parse(req.body);
  const inv = await createInvoice(d);
  await audit(req, "create invoice", inv.number);
  res.status(201).json(inv);
});
api.get("/invoices/:id", accounts, async (req, res) => res.json(found(await Invoice.findById(req.params.id).populate("booking", "ref title startDate"))));
api.post("/invoices/:id/payments", accounts, async (req, res) => {
  const p = z.object({ amount: positive, method: z.enum(["bank", "upi", "card", "cash", "cheque"]), reference: text(120).default("") }).parse(req.body);
  const inv = await addPayment(req.params.id, p, req.user.name);
  await audit(req, "add payment", `${inv.number}, ${amountText(p.amount, inv.currency)}`);
  res.status(201).json(inv);
});
api.post("/invoices/:id/payments/:payment/reverse", allow(), async (req, res) => {
  const { reason } = z.object({ reason: text(300).min(1) }).parse(req.body);
  if (!mongoose.isObjectIdOrHexString(req.params.payment)) throw new HttpError(404, "Payment not found");
  const { inv, amount: value } = await reversePayment(req.params.id, req.params.payment, reason, req.user.name);
  await audit(req, "reverse payment", `${inv.number}, ${amountText(value, inv.currency)}: ${reason}`);
  res.json(inv);
});
api.post("/invoices/:id/void", allow(), async (req, res) => {
  const inv = await Invoice.findOneAndUpdate({ _id: req.params.id, voidedAt: null, paid: 0 }, { voidedAt: new Date() }, { returnDocument: "after" });
  if (!inv) throw new HttpError(409, "Only an unpaid invoice can be voided");
  await audit(req, "void invoice", inv.number);
  res.json(inv);
});

/* ---- Reports and admin ---- */
api.get("/reports", async (req, res) => res.json(await reports(req.user, Math.min(730, Math.max(1, parseInt(req.query.days, 10) || 30)))));
const admin = allow();
const LoginName = text(200).toLowerCase().pipe(z.email().or(z.string().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, "Use a username of 3 to 40 letters, numbers, dots, dashes or underscores, or an email")));
const UserFields = z.object({ name: text(120).min(1), role: z.enum(ROLES), active: z.boolean(), password: z.string().min(10).max(72) });
api.get("/users", admin, async (_req, res) => res.json(await User.find().sort("name")));
api.post("/users", admin, async (req, res) => {
  const { password, ...d } = UserFields.omit({ active: true }).extend({ email: LoginName }).parse(req.body);
  const { email } = d;
  if (await User.exists({ email })) throw new HttpError(409, "That username is already taken");
  const u = await User.create({ ...d, passwordHash: await hash(password) });
  await audit(req, "create user", email);
  res.status(201).json({ id: u.id });
});
api.patch("/users/:id", admin, async (req, res) => {
  const { password, ...d } = UserFields.partial().parse(req.body);
  if (req.params.id === req.user.id && (d.active === false || (d.role && d.role !== "admin"))) throw new HttpError(400, "You cannot remove your own admin access");
  const u = found(await User.findById(req.params.id)).set(d);
  if (password) u.passwordHash = await hash(password);
  if (password || d.active === false) u.tokenVersion += 1;
  await u.save();
  await audit(req, "update user", u.email);
  res.json({ id: u.id });
});
api.get("/settings", admin, async (_req, res) => res.json(await getSettings()));
api.put("/settings", admin, async (req, res) => {
  const rate = z.number().min(0).max(100);
  const d = z.object({ gstRate: rate, tcsRate: rate, vatRate: rate, sellerIN: text(500), gstin: text(20), sellerAE: text(500), trn: text(20) }).parse(req.body);
  await getSettings();
  await audit(req, "update settings", JSON.stringify({ gst: d.gstRate, tcs: d.tcsRate, vat: d.vatRate }));
  res.json(await Settings.findByIdAndUpdate("main", d, { returnDocument: "after" }));
});
api.get("/audit", admin, async (_req, res) => res.json(await Audit.find().sort("-at").limit(200)));
api.use((_req, _res, next) => next(new HttpError(404, "Not found")));
