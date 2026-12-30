import mongoose from "mongoose";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { Booking, Guest, Lead, OPEN_STAGES, User, nextRef } from "./models.js";
import { HttpError } from "./auth.js";

export function normalisePhone(raw, site) {
  const s = String(raw ?? "").trim().replace(/^00/, "+");
  if (!s) return "";
  const home = site === "sfmtravels.co.in" ? "IN" : "AE";
  // Try the site's own country first, then the other one, then as a full number missing its "+" (common in Excel).
  for (const p of [parsePhoneNumberFromString(s, home), parsePhoneNumberFromString(s, home === "IN" ? "AE" : "IN"), parsePhoneNumberFromString("+" + s.replace(/\D/g, ""))])
    if (p?.isValid()) return p.number;
  return "";
}

const tripText = (d) => [d.destination, d.travelDate, (d.adults > 1 || d.children > 0) && `${d.adults ?? 1} adults, ${d.children ?? 0} children`].filter(Boolean).join(", ");

/** Every source comes through here. A repeat enquiry from someone with an open lead is added to that lead.
 * `inbound` means the customer wrote to us, so the lead is marked as waiting for an answer.
 * `owner` is the employee who entered it: they get the lead, unless it already belongs to someone. */
export async function captureLead(input, by = "system", { merge = true, inbound = false, owner } = {}) {
  const { externalId, phone: rawPhone, ...rest } = input;
  if (externalId) {
    const seen = await Lead.findOne({ externalIds: externalId });
    if (seen) return { lead: seen, result: "duplicate" };
  }
  const phone = normalisePhone(rawPhone, rest.site);
  const email = (rest.email ?? "").trim().toLowerCase();
  if (!phone && !email) throw new HttpError(400, "A valid phone number or email is needed");
  const entry = { type: rest.source, text: rest.message || "New enquiry", by, at: new Date() };
  try {
    if (merge) {
      const match = phone ? { phone } : { email };
      // The new trip details may differ from the lead's, so they are kept in the timeline.
      const trip = tripText(rest);
      const update = { $push: { activities: { ...entry, text: trip ? `${entry.text} (${trip})` : entry.text } } };
      if (inbound) update.$min = { waitingSince: entry.at }; // keeps the time of the first unanswered message
      if (externalId) update.$addToSet = { externalIds: externalId };
      const open = await Lead.findOneAndUpdate({ ...match, stage: mongoose.trusted({ $in: OPEN_STAGES }) }, update, { returnDocument: "after", sort: { createdAt: -1 } });
      if (open) {
        const blanks = Object.entries({ email, destination: rest.destination, travelDate: rest.travelDate }).filter(([k, v]) => v && !open[k]);
        if (blanks.length) await open.set(Object.fromEntries(blanks)).save();
        const claimed = owner && !open.assignedTo && await Lead.findOneAndUpdate({ _id: open._id, assignedTo: null }, { assignedTo: owner, $push: { activities: { type: "assigned", text: `Assigned to ${by}`, by, at: new Date() } } }, { returnDocument: "after" });
        return { lead: claimed || (owner ? await Lead.findById(open._id) : open), result: "merged" };
      }
    }
    const lead = await Lead.create({ ...rest, phone, email, assignedTo: owner, ref: await nextRef("LD"), activities: [entry], waitingSince: inbound ? entry.at : undefined, externalIds: externalId ? [externalId] : undefined });
    return { lead, result: "created" };
  } catch (err) {
    if (err.code === 11000 && externalId) return { lead: await Lead.findOne({ externalIds: externalId }), result: "duplicate" };
    throw err;
  }
}

const unassigned = (site) => ({ ...(site ? { site } : {}), assignedTo: null, stage: mongoose.trusted({ $in: OPEN_STAGES }) });

/** What an admin needs to share leads out: how many have nobody, and how many open leads each salesperson already has. */
export async function distribution(site) {
  const [waiting, staff, load] = await Promise.all([
    Lead.countDocuments(unassigned(site)), User.find({ role: "sales", active: true }).select("name").sort("name").lean(),
    Lead.aggregate([{ $match: { stage: { $in: OPEN_STAGES }, assignedTo: { $ne: null } } }, { $group: { _id: "$assignedTo", n: { $sum: 1 } } }])]);
  const open = new Map(load.map((x) => [String(x._id), x.n]));
  return { unassigned: waiting, staff: staff.map((u) => ({ ...u, open: open.get(String(u._id)) ?? 0 })) };
}

/** Deals open leads that have nobody, oldest first and one each in turn, until everyone has their share. */
export async function distributeLeads(shares, site, by) {
  const users = await User.find({ _id: mongoose.trusted({ $in: shares.map((s) => s.user) }), role: "sales", active: true });
  if (users.length !== shares.length) throw new HttpError(400, "Choose active sales employees, once each");
  const leads = await Lead.find(unassigned(site)).sort("createdAt").limit(shares.reduce((a, s) => a + s.count, 0)).select("_id").lean();
  const hands = shares.map((s) => ({ ...s, name: users.find((u) => u.id === s.user).name, ids: [] }));
  for (let i = 0; i < leads.length;) for (const h of hands) if (h.ids.length < h.count && i < leads.length) h.ids.push(leads[i++]._id);
  const out = [];
  for (const h of hands) {
    // Checked again here, so a lead someone was given in the meantime is left alone.
    const r = await Lead.updateMany({ _id: mongoose.trusted({ $in: h.ids }), assignedTo: null }, { assignedTo: h.user, $push: { activities: { type: "assigned", text: `Assigned to ${h.name}`, by, at: new Date() } } });
    out.push({ name: h.name, count: r.modifiedCount });
  }
  return out;
}

/** One click: lead becomes won, and its guest and booking are created together or not at all. */
export async function convertLead(id, data, by, scope = {}) {
  return mongoose.connection.transaction(async (session) => {
    const lead = await Lead.findOne({ _id: id, ...scope }).session(session);
    if (!lead) throw new HttpError(404, "Lead not found");
    if (lead.booking) throw new HttpError(409, "This lead is already converted");
    const q = lead.quotes.at(-1);
    const amount = data.amount ?? q?.amount;
    const currency = data.currency ?? q?.currency;
    if (data.startDate && data.endDate && data.endDate < data.startDate) throw new HttpError(400, "The end date is before the start date");
    if (amount == null || !currency) throw new HttpError(400, "Add a quote or enter the booking amount first");
    let guest = lead.phone ? await Guest.findOne({ phone: lead.phone }).session(session) : await Guest.findOne({ email: lead.email }).session(session);
    if (!guest) [guest] = await Guest.create([{ name: lead.name, phone: lead.phone, email: lead.email }], { session });
    const [booking] = await Booking.create([{
      ref: await nextRef("BK", session), guest: guest._id, lead: lead._id, site: lead.site,
      title: data.title || `${lead.destination || "Trip"} for ${lead.name}`, destination: lead.destination,
      startDate: data.startDate || lead.travelDate, endDate: data.endDate, adults: lead.adults, children: lead.children, amount, currency, notes: q?.details,
    }], { session });
    lead.set({ stage: "won", guest: guest._id, booking: booking._id, nextFollowUp: "", waitingSince: undefined });
    lead.activities.push({ type: "converted", text: `Booking ${booking.ref} created`, by });
    await lead.save({ session });
    return { guest: guest.id, booking: booking.id, ref: booking.ref };
  });
}
