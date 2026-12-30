import { Booking, Doc, Guest, Invoice, Lead, OPEN_STAGES, today } from "./models.js";
const group = (M, field, match = {}) => M.aggregate([{ $match: match }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }, { $sort: { n: -1 } }]);

export async function reports(user, days) {
  const { role } = user, mine = role === "admin" ? {} : { assignedTo: user._id }; // employees only see their own leads
  const since = { createdAt: { $gte: new Date(Date.now() - days * 864e5) } };
  const now = today(), soon = today(30), passportLimit = today(180);
  const active = { status: { $in: ["confirmed", "in-progress"] } };
  const [stages, sources, sites, booked, followUps, waiting, trips, docs, guests] = await Promise.all([
    ...["stage", "source", "site"].map((f) => group(Lead, f, { ...since, ...mine })),
    Booking.aggregate([{ $match: { ...since, status: { $ne: "cancelled" } } }, { $group: { _id: "$currency", n: { $sum: 1 }, amount: { $sum: "$amount" } } }]),
    Lead.aggregate([{ $match: { ...mine, stage: { $in: OPEN_STAGES }, nextFollowUp: { $gt: "", $lte: now } } }, { $sort: { nextFollowUp: 1 } }, { $limit: 20 }, { $project: { ref: 1, name: 1, phone: 1, nextFollowUp: 1, stage: 1 } }]),
    Lead.aggregate([{ $match: { ...mine, stage: { $in: OPEN_STAGES }, waitingSince: { $ne: null } } }, { $sort: { waitingSince: 1 } }, { $limit: 20 }, { $project: { name: 1, source: 1, waitingSince: 1 } }]),
    Booking.aggregate([{ $match: { ...active, startDate: { $gte: now, $lte: soon } } }, { $sort: { startDate: 1 } }, { $limit: 20 }, { $project: { ref: 1, title: 1, startDate: 1, status: 1, guest: 1 } }]),
    Doc.aggregate([{ $match: { expiresOn: { $gt: "", $lte: passportLimit } } }, { $sort: { expiresOn: 1 } }, { $limit: 20 }, { $project: { name: 1, kind: 1, expiresOn: 1, guest: 1 } }]),
    Guest.aggregate([{ $unwind: "$family" }, { $match: { "family.passportExpiry": { $gt: "", $lte: passportLimit } } }, { $sort: { "family.passportExpiry": 1 } }, { $limit: 20 }, { $project: { guest: "$_id", name: "$family.name", expiresOn: "$family.passportExpiry" } }]),
  ]);
  const total = stages.reduce((a, s) => a + s.n, 0), won = stages.find((s) => s._id === "won")?.n ?? 0;
  const out = { days, today: now, sales: { total, won, conversion: total ? Math.round((won / total) * 100) : 0, stages, sources, sites, booked, followUps, waiting }, ops: { trips, expiring: [...docs, ...guests.map((g) => ({ ...g, kind: "passport" }))] } };
  if (["admin", "accounts"].includes(role)) {
    // INR and AED are reported separately: adding them together would need an exchange rate.
    const match = { $match: { ...since, voidedAt: null } };
    // Unpaid invoices count however old they are: the period above must never hide money that is still owed.
    const owed = { $match: { voidedAt: null, $expr: { $lt: ["$paid", "$total"] } } }, late = { $and: [{ $gt: ["$dueDate", ""] }, { $lt: ["$dueDate", now] }] };
    const [money, taxes, receivables, overdue] = await Promise.all([
      Invoice.aggregate([match, { $group: { _id: "$currency", n: { $sum: 1 }, invoiced: { $sum: "$total" }, collected: { $sum: "$paid" } } }, { $sort: { _id: 1 } }]),
      Invoice.aggregate([match, { $unwind: "$taxes" }, { $group: { _id: { currency: "$currency", name: "$taxes.name" }, amount: { $sum: "$taxes.amount" } } }, { $sort: { _id: 1 } }]),
      Invoice.aggregate([owed, { $set: { left: { $subtract: ["$total", "$paid"] } } }, { $group: { _id: "$currency", n: { $sum: 1 }, amount: { $sum: "$left" }, overdue: { $sum: { $cond: [late, "$left", 0] } } } }, { $sort: { _id: 1 } }]),
      Invoice.aggregate([owed, { $match: { $expr: late } }, { $sort: { dueDate: 1 } }, { $limit: 20 }, { $project: { number: 1, billTo: 1, currency: 1, dueDate: 1, left: { $subtract: ["$total", "$paid"] } } }]),
    ]);
    out.finance = { money: money.map((m) => ({ ...m, outstanding: m.invoiced - m.collected })), taxes, receivables, overdue };
  }
  return out;
}
