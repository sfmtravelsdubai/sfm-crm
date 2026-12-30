import mongoose from "mongoose";
import { Booking, Invoice, getSettings, nextRef } from "./models.js";
import { HttpError } from "./auth.js";

const pct = (amount, rate) => Math.round((amount * rate) / 100);

/** India: GST (CGST + SGST for a customer in the same state, otherwise IGST), then TCS on the GST-inclusive value for overseas packages. UAE: VAT. */
export function computeTaxes({ market, subtotal, overseas, sameState = false, taxable = true }, s) {
  const taxes = [];
  if (market === "IN") {
    if (taxable && s.gstRate) {
      const half = s.gstRate / 2;
      if (sameState) for (const name of ["CGST", "SGST"]) taxes.push({ name, rate: half, amount: pct(subtotal, half) });
      else taxes.push({ name: "IGST", rate: s.gstRate, amount: pct(subtotal, s.gstRate) });
    }
    const gst = taxes.reduce((a, t) => a + t.amount, 0);
    if (overseas) taxes.push({ name: "TCS", rate: s.tcsRate, amount: pct(subtotal + gst, s.tcsRate) });
  } else if (taxable) taxes.push({ name: "VAT", rate: s.vatRate, amount: pct(subtotal, s.vatRate) });
  return { taxes, total: subtotal + taxes.reduce((a, t) => a + t.amount, 0) };
}

export async function createInvoice(d) {
  const booking = await Booking.findById(d.booking).populate("guest");
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status === "cancelled") throw new HttpError(409, "This booking is cancelled");
  const s = await getSettings();
  const market = booking.currency === "INR" ? "IN" : "AE";
  const subtotal = d.lines.reduce((a, l) => a + l.amount, 0);
  return Invoice.create({
    number: await nextRef(`SFM-${market}`), booking: booking._id, guest: booking.guest._id, market, currency: booking.currency, billTo: booking.guest.name,
    seller: market === "IN" ? s.sellerIN : s.sellerAE, taxId: market === "IN" ? s.gstin && `GSTIN ${s.gstin}` : s.trn && `TRN ${s.trn}`,
    lines: d.lines, dueDate: d.dueDate, subtotal, ...computeTaxes({ market, subtotal, overseas: d.overseas, sameState: d.sameState, taxable: d.taxable }, s),
  });
}

export async function addPayment(id, p, by) {
  // The balance check and the write are one operation, so two payments at once cannot overpay an invoice.
  const inv = await Invoice.findOneAndUpdate(
    { _id: id, voidedAt: null, $expr: mongoose.trusted({ $lte: [{ $add: ["$paid", p.amount] }, "$total"] }) },
    { $inc: { paid: p.amount }, $push: { payments: { ...p, by } } }, { returnDocument: "after" });
  if (!inv) throw new HttpError((await Invoice.exists({ _id: id })) ? 409 : 404, "Payment not added: the invoice is void, missing, or the amount is more than its balance");
  return inv;
}

/** Corrects a wrong entry. The payment stays on record, marked as reversed, and stops counting towards the balance. */
export async function reversePayment(id, paymentId, reason, by) {
  const p = (await Invoice.findById(id))?.payments.id(paymentId);
  if (!p) throw new HttpError(404, "Payment not found");
  const inv = await Invoice.findOneAndUpdate(
    { _id: id, payments: mongoose.trusted({ $elemMatch: { _id: p._id, reversedAt: null } }) },
    { $inc: { paid: -p.amount }, $set: { "payments.$.reversedAt": new Date(), "payments.$.reversedBy": by, "payments.$.reversedReason": reason } }, { returnDocument: "after" });
  if (!inv) throw new HttpError(409, "This payment is already reversed");
  return { inv, amount: p.amount };
}
