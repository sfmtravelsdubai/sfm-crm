import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Empty, Err, Field, Loading, Modal, Options, SITES, ago, api, can, day, fields, minor, money, plural, toast, useAction, useApi, useMe } from "./lib.jsx";
const STAGES = ["new", "contacted", "quoted", "follow-up", "won", "lost"];
const SOURCES = ["whatsapp", "website", "import", "phone", "walk-in", "referral"];
const inDays = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");

export function Leads() {
  const me = useMe(), edit = can(me, "sales");
  const [params, setParams] = useSearchParams();
  const [f, setF] = useState({ q: "", site: "", source: "", mine: "", unassigned: "", due: "" }), [limit, setLimit] = useState(50), [dialog, setDialog] = useState(""), [over, setOver] = useState("");
  const query = new URLSearchParams(f), { data, error, reload } = useApi(`/leads/board?${query}&limit=${limit}`);
  const { error: moveError, run } = useAction();
  const open = params.get("open"), show = (id, extra = {}) => setParams(id ? { open: id, ...extra } : {});
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target.checked ? "1" : "") : e.target.value });
  const drop = (stage) => (e) => {
    e.preventDefault(); setOver("");
    const [id, from] = e.dataTransfer.getData("text/plain").split("|");
    if (!id || from === stage) return;
    if (stage === "won" || stage === "lost") return show(id, { then: stage }); // these need a booking or a reason first
    run(async () => { await api(`/leads/${id}`, { method: "PATCH", body: { stage } }); await reload(); toast(`Moved to ${stage}`); });
  };
  return <>
    <div className="head"><h1>{me.role === "admin" ? "Leads" : "My leads"}</h1>{edit && <div className="row"><a className="button" href={`/api/leads/export.csv?${query}`} download>Export CSV</a>{me.role === "admin" && <button onClick={() => setDialog("distribute")}>Distribute leads</button>}<button onClick={() => setDialog("import")}>Import Excel / CSV</button><button className="primary" onClick={() => setDialog("new")}>Add lead</button></div>}</div>
    <div className="row filters"><input type="search" placeholder="Search name, phone, reference" aria-label="Search leads" value={f.q} onChange={set("q")} />
      <select aria-label="Website" value={f.site} onChange={set("site")}><option value="">Both websites</option><Options of={SITES} /></select>
      <select aria-label="Source" value={f.source} onChange={set("source")}><option value="">All sources</option><Options of={SOURCES} /></select>
      {me.role === "admin" && <><label className="check"><input type="checkbox" checked={!!f.mine} onChange={(e) => setF({ ...f, mine: e.target.checked ? "1" : "", unassigned: "" })} /> My leads</label><label className="check"><input type="checkbox" checked={!!f.unassigned} onChange={(e) => setF({ ...f, unassigned: e.target.checked ? "1" : "", mine: "" })} /> Unassigned</label></>}<label className="check"><input type="checkbox" checked={!!f.due} onChange={set("due")} /> Follow-up due</label></div>
    {data ? <Err>{error || moveError}</Err> : <Loading error={error} />}
    {data && <><div className="board">{data.columns.map(({ stage, items, total }) => <section key={stage} aria-label={stage} className={over === stage ? "over" : ""} onDragOver={(e) => { if (edit) { e.preventDefault(); setOver(stage); } }} onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget) || setOver("")} onDrop={drop(stage)}>
      <h2>{stage} <em>{total}</em></h2>{items.map((l) => { const q = l.quotes.at(-1), openLead = !["won", "lost"].includes(stage); return <button key={l._id} className="lead" draggable={edit && !l.booking} onDragStart={(e) => e.dataTransfer.setData("text/plain", `${l._id}|${stage}`)} onClick={() => show(l._id)}>
        <strong>{l.name}</strong><span>{l.destination || l.phone || l.email}</span>{q && <b>{money(q.amount, q.currency)}</b>}
        {openLead && l.waitingSince && <small className="late">Waiting for a reply, {ago(l.waitingSince)}</small>}
        {openLead && l.nextFollowUp && <small className={l.nextFollowUp <= data.today ? "late" : ""}>{l.nextFollowUp < data.today ? "Overdue" : "Follow up"} {day(l.nextFollowUp)}</small>}
        <small>{l.source} · {l.site.replace("sfmtravels", "")}{l.assignedTo ? ` · ${l.assignedTo.name}` : ""}</small></button>; })}
      {!total && <p className="empty">No leads</p>}{total > items.length && (limit < 500 ? <button onClick={() => setLimit(limit + 100)}>Show more ({total - items.length})</button> : <p className="empty">{total - items.length} more. Search to find them.</p>)}</section>)}</div></>}
    {dialog === "new" && <NewLead onClose={() => setDialog("")} onDone={({ lead, result, handledBy }) => { setDialog(""); reload(); if (!lead) return toast(`${handledBy} already has this customer. Your enquiry was added to their lead.`); show(lead._id); toast(result === "merged" ? "Added to this person's open lead" : "Lead added"); }} />}
    {dialog === "import" && <Import onClose={() => setDialog("")} onDone={reload} />}
    {dialog === "distribute" && <Distribute onClose={() => setDialog("")} onDone={({ total }) => { setDialog(""); reload(); toast(`${plural(total, "lead")} distributed`); }} />}
    {open && <Lead key={open} id={open} then={params.get("then")} edit={edit} onClose={() => show()} onChange={reload} />}
  </>;
}
const TripFields = ({ l = {} }) => <><Field label="Name" name="name" defaultValue={l.name} required /><Field label="Phone" name="phone" type="tel" defaultValue={l.phone} /><Field label="Email" name="email" type="email" defaultValue={l.email} />
  <Field label="Destination" name="destination" defaultValue={l.destination} /><Field label="Travel date" name="travelDate" type="date" defaultValue={l.travelDate} /><Field label="Adults" name="adults" type="number" min="1" max="500" defaultValue={l.adults ?? 1} required /><Field label="Children" name="children" type="number" min="0" max="500" defaultValue={l.children ?? 0} required /></>;
const numbers = (f) => ({ ...f, adults: +f.adults, children: +f.children });

function NewLead({ onClose, onDone }) {
  const { busy, error, run } = useAction();
  return <Modal title="Add lead" onClose={onClose} wide><form className="form two" onSubmit={(e) => { const f = fields(e); run(async () => onDone(await api("/leads", { method: "POST", body: numbers(f) }))); }}>
    <TripFields /><Field label="Website / market"><select name="site"><Options of={SITES} /></select></Field><Field label="Source"><select name="source"><Options of={["phone", "walk-in", "referral", "whatsapp"]} /></select></Field>
    <div className="all"><Field label="Requirement"><textarea name="message" rows="3" /></Field><Err>{error}</Err></div><button className="primary" disabled={busy}>Save lead</button></form></Modal>;
}
function Import({ onClose, onDone }) {
  const { busy, error, run } = useAction(), [out, setOut] = useState(null);
  return <Modal title="Import leads" onClose={onClose}><form className="form" onSubmit={(e) => { e.preventDefault(); const body = new FormData(e.currentTarget); run(async () => { setOut(await api("/leads/import", { method: "POST", body })); onDone(); }); }}>
    <p>The first row must have a <b>Name</b> column and a <b>Phone</b> or <b>Email</b> column. Destination, Travel Date, Adults, Children and Notes are optional.</p>
    <Field label="Website / market"><select name="site"><Options of={SITES} /></select></Field><Field label="File (.xlsx or .csv)" name="file" type="file" accept=".xlsx,.csv" required /><Err>{error}</Err>
    {out && <div role="status"><p><b>{out.created}</b> added, <b>{out.merged}</b> matched to open leads, <b>{out.skipped.length}</b> skipped.</p><ul>{out.skipped.slice(0, 50).map((s) => <li key={s.row}>Row {s.row}: {s.reason}</li>)}</ul></div>}
    <button className="primary" disabled={busy}>{busy ? "Importing…" : "Import"}</button></form></Modal>;
}
function Distribute({ onClose, onDone }) {
  const [site, setSite] = useState(""), [off, setOff] = useState([]), [typed, setTyped] = useState(null); // typed: the admin's own numbers, instead of an even split
  const { data, error: loadError } = useApi(`/leads/distribute?site=${site}`), { busy, error, run } = useAction();
  if (!data) return <Modal title="Distribute leads" onClose={onClose}><Loading error={loadError} /></Modal>;
  const { unassigned, staff } = data, on = staff.filter((u) => !off.includes(u._id));
  const even = Object.fromEntries(on.map((u, i) => [u._id, Math.floor(unassigned / on.length) + (i < unassigned % on.length ? 1 : 0)]));
  const counts = typed ?? even, shares = on.map((u) => ({ user: u._id, count: Number(counts[u._id]) || 0 })).filter((s) => s.count > 0), total = shares.reduce((a, s) => a + s.count, 0);
  const toggle = (u) => { setTyped(null); setOff(off.includes(u._id) ? off.filter((x) => x !== u._id) : [...off, u._id]); };
  return <Modal title="Distribute leads" onClose={onClose}><form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => onDone(await api("/leads/distribute", { method: "POST", body: { ...(site ? { site } : {}), shares } }))); }}>
    <Field label="Website / market"><select value={site} onChange={(e) => { setSite(e.target.value); setTyped(null); }}><option value="">Both websites</option><Options of={SITES} /></select></Field>
    <p><b>{plural(unassigned, "open lead")}</b> with nobody assigned. The oldest are given out first.</p>
    {staff.length ? <div className="scroll"><table><thead><tr><th>Employee</th><th>Open leads now</th><th>Give</th></tr></thead><tbody>{staff.map((u) => { const active = !off.includes(u._id); return <tr key={u._id}><td><label className="check"><input type="checkbox" checked={active} onChange={() => toggle(u)} /> {u.name}</label></td><td>{u.open}</td><td><input type="number" min="0" max={Math.min(unassigned, 5000)} aria-label={`Leads for ${u.name}`} disabled={!active} value={active ? counts[u._id] : 0} onChange={(e) => setTyped({ ...counts, [u._id]: e.target.value })} /></td></tr>; })}</tbody></table></div>
      : <Empty>No active sales employees yet. <Link to="/settings">Add them in Settings</Link>.</Empty>}
    {typed && <button type="button" onClick={() => setTyped(null)}>Split evenly</button>}
    <Err>{error || loadError || (total > unassigned ? `That is ${total} leads, but only ${unassigned} are unassigned.` : "")}</Err>
    <button className="primary" disabled={busy || !total || total > unassigned}>{total ? `Distribute ${plural(total, "lead")}` : "Nothing to distribute"}</button></form></Modal>;
}
function Lead({ id, then, edit, onClose, onChange }) {
  const me = useMe();
  const { data: l, error: loadError, reload } = useApi(`/leads/${id}`), { data: staff } = useApi("/staff");
  const { busy, error, run } = useAction(), go = useNavigate(), [panel, setPanel] = useState(then ?? "");
  const act = (path, method, body, done) => run(async () => { await api(`/leads/${id}${path}`, { method, body }); await reload(); onChange(); setPanel(""); if (done) toast(done); return true; });
  const patch = (body, done = "Saved") => act("", "PATCH", body, done);
  if (!l) return <Modal title="Lead" onClose={onClose}><Loading error={loadError} /></Modal>;
  const quote = l.quotes.at(-1), openLead = edit && !l.booking;
  const wa = l.phone && `https://wa.me/${l.phone.slice(1)}`;
  const quoteText = quote && `Hello ${l.name}, here is your SFM Travels quote${l.destination ? ` for ${l.destination}` : ""}: ${money(quote.amount, quote.currency)}.${quote.details ? ` It includes: ${quote.details}.` : ""} Reply here to confirm or ask for changes.`;
  return <Modal title={`${l.name} · ${l.ref}`} onClose={onClose} wide><Err>{error}</Err>
    {openLead && l.waitingSince && <div className="row panel waiting"><span className="late">Waiting for a reply, {ago(l.waitingSince)}</span><button className="small" disabled={busy} onClick={() => patch({ answered: true }, "Marked as answered")}>Mark as answered</button></div>}
    <div className="split"><div>
    {panel === "edit" ? <form className="form two" onSubmit={(e) => patch(numbers(fields(e)), "Lead saved")}><TripFields l={l} /><div className="row all"><button className="primary" disabled={busy}>Save</button><button type="button" onClick={() => setPanel("")}>Cancel</button></div></form> : <>
      <dl><dt>Phone</dt><dd>{l.phone ? <><a href={`tel:${l.phone}`}>{l.phone}</a> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></> : "—"}</dd><dt>Email</dt><dd>{l.email ? <a href={`mailto:${l.email}`}>{l.email}</a> : "—"}</dd><dt>Source</dt><dd>{l.source}, {l.site}</dd><dt>Trip</dt><dd>{[l.destination, l.travelDate && day(l.travelDate)].filter(Boolean).join(", ") || "—"}</dd><dt>Travellers</dt><dd>{plural(l.adults, "adult")}{l.children ? `, ${plural(l.children, "child", "children")}` : ""}</dd>{l.lostReason && l.stage === "lost" && <><dt>Lost because</dt><dd>{l.lostReason}</dd></>}</dl>
      {l.message && <p className="note">{l.message}</p>}{openLead && <button className="small" onClick={() => setPanel("edit")}>Edit details</button>}</>}
    {l.booking ? <p><Link to={`/bookings/${l.booking._id}`}>Open booking {l.booking.ref}</Link></p> : edit && <><h3>Next step</h3><div className="form two">
      <Field label="Stage"><select value={panel === "lost" ? "lost" : l.stage} disabled={busy} onChange={(e) => (e.target.value === "lost" ? setPanel("lost") : patch({ stage: e.target.value }, `Moved to ${e.target.value}`))}><Options of={STAGES.filter((s) => s !== "won")} /></select></Field>
      {me.role === "admin" && <Field label="Assigned to"><select value={l.assignedTo?._id ?? ""} disabled={busy} onChange={(e) => patch({ assignedTo: e.target.value || null })}><option value="">Nobody</option>{staff?.map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}</select></Field>}
      <Field label="Follow up on" key={l.nextFollowUp} type="date" defaultValue={l.nextFollowUp} onBlur={(e) => e.target.value !== (l.nextFollowUp ?? "") && patch({ nextFollowUp: e.target.value })} /><div className="row">{[["Tomorrow", 1], ["3 days", 3], ["1 week", 7]].map(([t, n]) => <button key={n} className="small" disabled={busy} onClick={() => patch({ nextFollowUp: inDays(n) })}>{t}</button>)}</div></div>
      {panel === "lost" && l.stage !== "lost" && <form className="form panel" onSubmit={(e) => patch({ stage: "lost", ...fields(e) }, "Marked as lost")}><Field label="Why was this lead lost?" name="lostReason" required autoFocus /><div className="row"><button className="primary" disabled={busy}>Mark as lost</button><button type="button" onClick={() => setPanel("")}>Cancel</button></div></form>}</>}
    <h3>Quotes</h3>{l.quotes.length ? <ul className="list">{l.quotes.map((x) => <li key={x._id}><b>{money(x.amount, x.currency)}</b><span>{x.details}</span><small>{day(x.at)}</small></li>)}</ul> : <Empty>No quotes yet.</Empty>}
    {quote && wa && openLead && <p><a href={`${wa}?text=${encodeURIComponent(quoteText)}`} target="_blank" rel="noreferrer">Send latest quote on WhatsApp</a></p>}
    {openLead && <form className="form two" onSubmit={(e) => { const f = fields(e), form = e.currentTarget; act("/quotes", "POST", { ...f, amount: minor(f.amount) }, "Quote added").then((ok) => ok && form.reset()); }}><Field label="Amount" name="amount" type="number" min="0.01" step="0.01" required /><Field label="Currency"><select name="currency" defaultValue={l.site === "sfmtravels.com" ? "AED" : "INR"}><Options of={["INR", "AED"]} /></select></Field><Field label="What is included" name="details" /><button disabled={busy}>Add quote</button></form>}
    {openLead && (panel === "won" && quote ? <form className="form two panel" onSubmit={(e) => { const f = fields(e); run(async () => { const r = await api(`/leads/${id}/convert`, { method: "POST", body: f }); toast(`Booking ${r.ref} created`); go(`/bookings/${r.booking}`); }); }}><Field label="Trip name" name="title" defaultValue={`${l.destination || "Trip"} for ${l.name}`} required /><Field label="Starts" name="startDate" type="date" defaultValue={l.travelDate} /><Field label="Ends" name="endDate" type="date" /><div className="row all"><button className="primary" disabled={busy}>Create booking</button><button type="button" onClick={() => setPanel("")}>Cancel</button></div></form>
      : <button className="primary big" disabled={busy || !quote} onClick={() => setPanel("won")}>{quote ? `Convert to booking (${money(quote.amount, quote.currency)})` : "Add a quote to convert"}</button>)}
  </div><div><h3>Activity</h3>
    {edit && <form className="row" onSubmit={(e) => { const f = fields(e), form = e.currentTarget; act("/notes", "POST", f).then((ok) => ok && form.reset()); }}><select name="type" aria-label="Type"><Options of={["note", "call", "whatsapp", "email"]} /></select><input className="grow" name="text" aria-label="Note" placeholder="What happened?" required /><button disabled={busy}>Add</button></form>}
    <ol className="timeline">{[...l.activities].reverse().map((a, i) => <li key={i}><b>{a.type}</b> {a.text}<small>{a.by}, {new Date(a.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</small></li>)}</ol></div></div></Modal>;
}
