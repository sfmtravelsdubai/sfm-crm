import { parse } from "csv-parse/sync";
import { readSheet } from "read-excel-file/node";
import { captureLead } from "./leads.js";
import { HttpError } from "./auth.js";

const COLUMNS = {
  name: ["name", "fullname", "customer", "customername", "guest", "guestname", "clientname"],
  phone: ["phone", "mobile", "phonenumber", "mobilenumber", "mobileno", "phoneno", "contact", "contactnumber", "whatsapp", "whatsappnumber"],
  email: ["email", "emailid", "emailaddress", "mail"],
  destination: ["destination", "place", "package", "tour", "city"],
  travelDate: ["traveldate", "date", "departure", "departuredate"],
  adults: ["adults", "travellers", "travelers", "pax", "guests"],
  children: ["children", "kids", "child"],
  message: ["message", "notes", "remarks", "requirement", "comments"],
};
const key = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
const cell = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());
const count = (v, fallback) => { const n = parseInt(v, 10); return n >= 0 && n <= 500 ? n : fallback; };
// Only unambiguous dates are used. Others stay in the message, because 03/04 could mean March or April.
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export async function importLeads(file, site, by, owner) {
  let rows;
  try {
    rows = /\.csv$/i.test(file.originalname)
      ? parse(file.buffer, { bom: true, relax_column_count: true, skip_empty_lines: true })
      : await readSheet(file.buffer);
  } catch { throw new HttpError(400, "This file could not be read. Save it as .xlsx or .csv and try again."); }
  const [header = [], ...body] = rows;
  if (body.length > 5000) throw new HttpError(400, "Import at most 5,000 rows at a time");
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([f, names]) => [f, header.findIndex((h) => names.includes(key(h)))]));
  if (at.name < 0 || (at.phone < 0 && at.email < 0)) throw new HttpError(400, "The first row needs a Name column and a Phone or Email column");
  const out = { created: 0, merged: 0, skipped: [] };
  for (const [i, row] of body.entries()) {
    const get = (f) => (at[f] < 0 ? "" : cell(row[at[f]]));
    if (!row.some((v) => cell(v))) continue;
    const date = get("travelDate");
    try {
      if (!get("name")) throw new HttpError(400, "Name is empty");
      const { result } = await captureLead({
        name: get("name").slice(0, 120), phone: get("phone"), email: get("email"), destination: get("destination").slice(0, 200), source: "import", site,
        travelDate: isDate(date) ? date : "", adults: count(get("adults"), 1), children: count(get("children"), 0),
        message: [get("message"), date && !isDate(date) ? `Travel date: ${date}` : ""].filter(Boolean).join("\n").slice(0, 4000),
      }, by, { owner });
      out[result] += 1;
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      out.skipped.push({ row: i + 2, reason: err.message });
    }
  }
  return out;
}
