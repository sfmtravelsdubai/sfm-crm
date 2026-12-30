import { useState } from "react";
import { Err, Field, Modal, Options, Tag, api, fields, toast, useAction, useApi, useMe } from "./lib.jsx";
export function Admin() {
  const me = useMe();
  return <><div className="head"><h1>Settings</h1></div><div className="grid"><Password />{me.role === "admin" && <><Billing /><Team /><AuditLog /></>}</div></>;
}
function Password() {
  const { busy, error, run } = useAction(), [done, setDone] = useState(false);
  return <section className="card"><h2>Your password</h2><form className="form" onSubmit={(e) => { const body = fields(e), form = e.currentTarget; setDone(false); run(async () => { await api("/me/password", { method: "POST", body }); form.reset(); setDone(true); }); }}><Field label="Current password" name="current" type="password" autoComplete="current-password" required /><Field label="New password (10 or more characters)" name="next" type="password" minLength="10" maxLength="72" autoComplete="new-password" required /><Err>{error}</Err>{done && <p role="status">Password changed.</p>}<button disabled={busy}>Change password</button></form></section>;
}
function Billing() {
  const { data: s, error: loadError } = useApi("/settings"), { busy, error, run } = useAction(), [done, setDone] = useState(false);
  return <section className="card"><h2>Billing</h2><Err>{loadError}</Err>{s && <form className="form two" onSubmit={(e) => { const f = fields(e); setDone(false); run(async () => { await api("/settings", { method: "PUT", body: { ...f, gstRate: +f.gstRate, tcsRate: +f.tcsRate, vatRate: +f.vatRate } }); setDone(true); }); }}>
    {[["gstRate", "GST % (India)"], ["tcsRate", "TCS % (India, overseas)"], ["vatRate", "VAT % (UAE)"]].map(([k, l]) => <Field key={k} label={l} name={k} type="number" min="0" max="100" step="0.01" defaultValue={s[k]} required />)}
    {[["sellerIN", "India business name and address"], ["gstin", "GSTIN"], ["sellerAE", "UAE business name and address"], ["trn", "TRN"]].map(([k, l]) => <Field key={k} label={l} name={k} defaultValue={s[k]} />)}
    <p>Changes apply to new invoices only.</p><Err>{error}</Err>{done && <p role="status">Saved.</p>}<button disabled={busy}>Save billing</button></form>}</section>;
}
function Team() {
  const { data, error: loadError, reload } = useApi("/users"), { busy, error, run } = useAction(), me = useMe(), [reset, setReset] = useState(null);
  const patch = (u, body) => run(async () => { await api(`/users/${u._id}`, { method: "PATCH", body }); await reload(); });
  return <section className="card span"><h2>Team</h2><p>Add each employee with a username and a first password. They can change the password after logging in. Only people with the sales role can be given leads under Leads → Distribute leads.</p><Err>{error || loadError}</Err><div className="scroll"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>{data?.map((u) => <tr key={u._id}><td>{u.name}</td><td>{u.email}</td><td><select aria-label={`Role of ${u.name}`} value={u.role} disabled={busy || u._id === me.id} onChange={(e) => patch(u, { role: e.target.value })}><Options of={["admin", "sales", "ops", "accounts"]} /></select></td><td><Tag>{u.active ? "active" : "disabled"}</Tag></td><td>{u._id !== me.id && <><button className="ghost" disabled={busy} onClick={() => patch(u, { active: !u.active })}>{u.active ? "Disable" : "Enable"}</button><button className="ghost" onClick={() => setReset(u)}>Reset password</button></>}</td></tr>)}</tbody></table></div>
    <form className="form inline" onSubmit={(e) => { const body = fields(e), form = e.currentTarget; run(async () => { await api("/users", { method: "POST", body }); form.reset(); await reload(); toast("Employee added"); }); }}><Field label="Name" name="name" required /><Field label="Username (or email)" name="email" minLength="3" maxLength="200" autoComplete="off" autoCapitalize="none" spellCheck="false" required /><Field label="Role"><select name="role"><Options of={["sales", "ops", "accounts", "admin"]} /></select></Field><Field label="First password (10 or more)" name="password" type="password" minLength="10" maxLength="72" autoComplete="new-password" required /><button disabled={busy}>Add employee</button></form>
    {reset && <Modal title={`Reset password for ${reset.name}`} onClose={() => setReset(null)}><form className="form" onSubmit={(e) => { const body = fields(e); run(async () => { await api(`/users/${reset._id}`, { method: "PATCH", body }); setReset(null); toast("Password reset"); }); }}><p>This signs {reset.name} out everywhere.</p><Field label="New password (10 or more characters)" name="password" type="password" minLength="10" maxLength="72" autoComplete="new-password" required /><Err>{error}</Err><button className="primary" disabled={busy}>Reset password</button></form></Modal>}</section>;
}
function AuditLog() {
  const { data, error } = useApi("/audit");
  return <section className="card span"><h2>Audit log</h2><Err>{error}</Err><ul className="list audit">{data?.map((a) => <li key={a._id}><b>{a.action}</b><span>{a.target}</span><small>{a.user}, {new Date(a.at).toLocaleString("en-GB")}</small></li>)}</ul></section>;
}
