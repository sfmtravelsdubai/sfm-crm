import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Err, Field, Me, Toaster, api, can, fields, useAction } from "./lib.jsx";
import { Dashboard } from "./Dashboard.jsx";
import { Leads } from "./Leads.jsx";
import { Booking, Bookings, Guest, Guests } from "./Guests.jsx";
import { Invoice, Invoices } from "./Invoices.jsx";
import { Admin } from "./Admin.jsx";
import "./styles.css";
import "./brand.css";
import seal from "./assets/seal.jpg";

function Login({ onDone }) {
  const { busy, error, run } = useAction(), [shown, setShown] = useState(false);
  return <main className="login"><form className="card" onSubmit={(e) => { const body = fields(e); run(async () => onDone(await api("/login", { method: "POST", body }))); }}>
    <img className="seal" src={seal} alt="SFM Tour and Travels" width="96" height="96" /><h1>SFM Travels CRM</h1><p>Log in to manage your leads, guests and trips.</p>
    <Field label="Username or email" name="email" autoComplete="username" autoCapitalize="none" spellCheck="false" required autoFocus />
    <div className="field"><label htmlFor="password">Password</label><div className="secret"><input id="password" name="password" type={shown ? "text" : "password"} autoComplete="current-password" required />
      <button type="button" className="ghost" aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} onClick={() => setShown(!shown)}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{shown && <path d="M4 4l16 16" />}</svg></button></div></div>
    <Err>{error}</Err><button className="primary" disabled={busy}>Log in</button>
  </form></main>;
}
function App() {
  const [me, setMe] = useState(undefined);
  useEffect(() => {
    api("/me").then(setMe, () => setMe(null));
    const out = () => setMe(null);
    window.addEventListener("signed-out", out);
    return () => window.removeEventListener("signed-out", out);
  }, []);
  if (me === undefined) return null;
  if (!me) return <Login onDone={setMe} />;
  const money = can(me, "accounts");
  return <Me.Provider value={me}><div className="shell">
    <nav>
      <strong><img className="seal" src={seal} alt="" width="42" height="42" /><span>SFM Travels</span></strong>
      <NavLink to="/" end>Dashboard</NavLink><NavLink to="/leads">Leads</NavLink><NavLink to="/guests">Guests</NavLink><NavLink to="/bookings">Bookings</NavLink>
      {money && <NavLink to="/invoices">Accounts</NavLink>}<NavLink to="/settings">Settings</NavLink>
      <div className="who"><span>{me.name}<small>{me.role}</small></span><button className="ghost" onClick={() => api("/logout", { method: "POST" }).finally(() => setMe(null))}>Log out</button></div>
    </nav>
    <Toaster /><main><Routes>
      <Route path="/" element={<Dashboard />} /><Route path="/leads" element={<Leads />} />
      <Route path="/guests" element={<Guests />} /><Route path="/guests/:id" element={<Guest />} />
      <Route path="/bookings" element={<Bookings />} /><Route path="/bookings/:id" element={<Booking />} />
      {money && <><Route path="/invoices" element={<Invoices />} /><Route path="/invoices/:id" element={<Invoice />} /></>}
      <Route path="/settings" element={<Admin />} /><Route path="*" element={<Navigate to="/" replace />} />
    </Routes></main>
  </div></Me.Provider>;
}
createRoot(document.getElementById("root")).render(<BrowserRouter><App /></BrowserRouter>);
