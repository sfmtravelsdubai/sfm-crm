import { useState } from "react";
import { Link } from "react-router-dom";
import { useMe, Empty, Err, Loading, Tag, ago, day, money, useApi } from "./lib.jsx";
const Bars = ({ rows }) => { const max = Math.max(1, ...rows.map((r) => r.n)); return rows.length ? <ul className="bars">{rows.map((r) => <li key={r._id}><span>{r._id ?? "unknown"}</span><i><b style={{ width: `${(r.n / max) * 100}%` }} /></i><em>{r.n}</em></li>)}</ul> : <Empty>No leads in this period.</Empty>; };
const Stat = ({ label, children }) => <div className="card stat"><span>{label}</span><strong>{children}</strong></div>;

export function Dashboard() {
  const me = useMe(), my = me.role === "admin" ? "" : "My ", [days, setDays] = useState(30);
  const { data: r, error } = useApi(`/reports?days=${days}`);
  return <>
    <div className="head banner"><div><h1>Dashboard</h1><p>Welcome, {me.name}. Here is how SFM Travels is doing.</p></div><select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option></select></div>
    {!r ? <Loading error={error} /> : <Err>{error}</Err>}
    {r && <>
      <div className="grid stats"><Stat label={my ? "My new leads" : "New leads"}>{r.sales.total}</Stat><Stat label={my ? "My won leads" : "Won"}>{r.sales.won}</Stat><Stat label={my ? "My conversion" : "Conversion"}>{r.sales.conversion}%</Stat>{r.sales.booked.map((b) => <Stat key={b._id} label={`Booked (${b._id})`}>{money(b.amount, b._id)}</Stat>)}{r.finance?.receivables.map((x) => <Stat key={x._id} label={`To collect, all time (${x._id})`}>{money(x.amount, x._id)}</Stat>)}</div>
      <div className="grid">
        <section className="card"><h2>Waiting for a reply</h2>{r.sales.waiting.length ? <ul className="list">{r.sales.waiting.map((l) => <li key={l._id}><Link to={`/leads?open=${l._id}`}>{l.name}</Link><Tag>{l.source}</Tag><span className="late">{ago(l.waitingSince)}</span></li>)}</ul> : <Empty>Every customer has been answered.</Empty>}</section>
        {r.finance && <section className="card"><h2>Overdue invoices</h2>{r.finance.overdue.length ? <><ul className="list">{r.finance.overdue.map((i) => <li key={i._id}><Link to={`/invoices/${i._id}`}>{i.number}</Link><span>{i.billTo}</span><b>{money(i.left, i.currency)}</b><span className="late">Due {day(i.dueDate)}</span></li>)}</ul><p>Total overdue: <b>{r.finance.receivables.filter((x) => x.overdue).map((x) => money(x.overdue, x._id)).join(" and ")}</b></p></> : <Empty>No invoices are past their due date.</Empty>}</section>}
        <section className="card"><h2>{my}Leads by stage</h2><Bars rows={r.sales.stages} /></section>
        <section className="card"><h2>{my}Leads by source</h2><Bars rows={r.sales.sources} /></section>
        <section className="card"><h2>{my}Leads by website</h2><Bars rows={r.sales.sites} /></section>
        <section className="card"><h2>Follow-ups due</h2>{r.sales.followUps.length ? <ul className="list">{r.sales.followUps.map((l) => <li key={l._id}><Link to={`/leads?open=${l._id}`}>{l.name}</Link><span className={l.nextFollowUp < r.today ? "late" : ""}>{l.nextFollowUp < r.today ? "Overdue, " : ""}{day(l.nextFollowUp)}</span></li>)}</ul> : <Empty>Nothing due today.</Empty>}</section>
        <section className="card"><h2>Trips in the next 30 days</h2>{r.ops.trips.length ? <ul className="list">{r.ops.trips.map((b) => <li key={b._id}><Link to={`/bookings/${b._id}`}>{b.title}</Link><span>{day(b.startDate)}</span></li>)}</ul> : <Empty>No upcoming trips.</Empty>}</section>
        <section className="card"><h2>Expired or expiring within 6 months</h2>{r.ops.expiring.length ? <ul className="list">{r.ops.expiring.map((d, i) => <li key={i}><Link to={`/guests/${d.guest}`}>{d.name}</Link><Tag>{d.kind}</Tag><span className={d.expiresOn < r.today ? "late" : ""}>{day(d.expiresOn)}</span></li>)}</ul> : <Empty>No documents need attention.</Empty>}</section>
        {r.finance && <section className="card span"><h2>Finance: invoices created in this period</h2>{r.finance.money.length ? <div className="scroll"><table><thead><tr><th>Currency</th><th>Invoices</th><th>Invoiced</th><th>Collected</th><th>Still unpaid</th><th>Taxes</th></tr></thead><tbody>{r.finance.money.map((m) => <tr key={m._id}><td>{m._id}</td><td>{m.n}</td><td>{money(m.invoiced, m._id)}</td><td>{money(m.collected, m._id)}</td><td>{money(m.outstanding, m._id)}</td><td>{r.finance.taxes.filter((t) => t._id.currency === m._id).map((t) => `${t._id.name} ${money(t.amount, m._id)}`).join(", ") || "—"}</td></tr>)}</tbody></table></div> : <Empty>No invoices in this period.</Empty>}</section>}
      </div></>}
  </>;
}
