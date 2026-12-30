import mongoose from "mongoose";
const { Schema, model } = mongoose;
const { ObjectId } = Schema.Types;
mongoose.set("sanitizeFilter", true);
mongoose.set("strictQuery", "throw");

export const SITES = ["sfmtravels.com", "sfmtravels.co.in"];
export const SOURCES = ["whatsapp", "website", "import", "phone", "walk-in", "referral"];
export const STAGES = ["new", "contacted", "quoted", "follow-up", "won", "lost"];
export const OPEN_STAGES = ["new", "contacted", "quoted", "follow-up"];
export const ROLES = ["admin", "sales", "ops", "accounts"];
export const CURRENCIES = ["INR", "AED"];
export const BOOKING_STATUSES = ["confirmed", "in-progress", "completed", "cancelled"];
export const DOC_KINDS = ["passport", "visa", "ticket", "voucher", "insurance", "id", "other"];

const ts = { timestamps: true };
// All money is stored as whole minor units (paise / fils) so totals never pick up rounding errors.
const money = { type: Number, min: 0, validate: Number.isSafeInteger };

export const User = model("User", new Schema({
  name: String, email: { type: String, unique: true }, // what the person logs in with: a username or an email
  passwordHash: { type: String, select: false },
  role: { type: String, enum: ROLES }, active: { type: Boolean, default: true }, tokenVersion: { type: Number, default: 0 },
}, ts));

const activity = new Schema({ type: String, text: String, by: String, at: { type: Date, default: Date.now } }, { _id: false });
const quote = new Schema({ amount: money, currency: { type: String, enum: CURRENCIES }, details: String, by: String, at: { type: Date, default: Date.now } });

const leadSchema = new Schema({
  ref: { type: String, unique: true }, name: String, phone: String, email: String,
  source: { type: String, enum: SOURCES }, site: { type: String, enum: SITES },
  stage: { type: String, enum: STAGES, default: "new" }, lostReason: String,
  destination: String, travelDate: String, adults: { type: Number, default: 1 }, children: { type: Number, default: 0 },
  message: String, assignedTo: { type: ObjectId, ref: "User" }, nextFollowUp: String,
  waitingSince: Date, // the customer wrote and nobody has answered yet
  quotes: [quote], activities: [activity], externalIds: { type: [String], default: undefined },
  guest: { type: ObjectId, ref: "Guest" }, booking: { type: ObjectId, ref: "Booking" },
}, ts);
leadSchema.index({ externalIds: 1 }, { unique: true, sparse: true });
leadSchema.index({ phone: 1, stage: 1 });
leadSchema.index({ createdAt: -1 });
export const Lead = model("Lead", leadSchema);

const guestSchema = new Schema({
  name: String, phone: String, email: String, nationality: String, notes: String,
  family: [new Schema({ name: String, relation: String, dob: String, passportExpiry: String })],
}, ts);
guestSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $gt: "" } } });
export const Guest = model("Guest", guestSchema);

export const Booking = model("Booking", new Schema({
  ref: { type: String, unique: true }, guest: { type: ObjectId, ref: "Guest", index: true }, lead: { type: ObjectId, ref: "Lead" },
  site: { type: String, enum: SITES }, title: String, destination: String, startDate: String, endDate: String,
  adults: Number, children: Number, amount: money, currency: { type: String, enum: CURRENCIES },
  status: { type: String, enum: BOOKING_STATUSES, default: "confirmed" }, notes: String,
  itinerary: [new Schema({ date: String, text: String })],
}, ts));

export const Invoice = model("Invoice", new Schema({
  number: { type: String, unique: true }, booking: { type: ObjectId, ref: "Booking", index: true }, guest: { type: ObjectId, ref: "Guest", index: true },
  market: { type: String, enum: ["IN", "AE"] }, currency: { type: String, enum: CURRENCIES }, billTo: String, taxId: String, seller: String,
  lines: [new Schema({ description: String, amount: money }, { _id: false })],
  subtotal: money, taxes: [new Schema({ name: String, rate: Number, amount: money }, { _id: false })], total: money,
  paid: { ...money, default: 0 }, voidedAt: Date, dueDate: String,
  payments: [new Schema({ amount: money, method: String, reference: String, by: String, at: { type: Date, default: Date.now }, reversedAt: Date, reversedBy: String, reversedReason: String })],
}, ts));

export const Doc = model("Document", new Schema({
  guest: { type: ObjectId, ref: "Guest", index: true }, kind: { type: String, enum: DOC_KINDS }, name: String, mime: String, size: Number,
  expiresOn: String, storageKey: { type: String, select: false }, uploadedBy: String,
}, ts));

export const Audit = model("Audit", new Schema({ user: String, action: String, target: String, at: { type: Date, default: Date.now } }));
export const Settings = model("Settings", new Schema({
  _id: String, gstRate: { type: Number, default: 5 }, tcsRate: { type: Number, default: 2 }, vatRate: { type: Number, default: 5 },
  sellerIN: { type: String, default: "SFM Travels" }, gstin: { type: String, default: "" },
  sellerAE: { type: String, default: "SFM Travels" }, trn: { type: String, default: "" },
}));
const Counter = model("Counter", new Schema({ _id: String, n: Number }));

export async function nextRef(prefix, session) {
  const year = today().slice(0, 4);
  const c = await Counter.findOneAndUpdate({ _id: `${prefix}-${year}` }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after", session });
  return `${prefix}-${year}-${String(c.n).padStart(4, "0")}`;
}
export const getSettings = () => Settings.findByIdAndUpdate("main", {}, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
export const today = (plusDays = 0) => new Date(Date.now() + plusDays * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
