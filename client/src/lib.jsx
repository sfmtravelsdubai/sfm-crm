import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
export const SITES = ["sfmtravels.com", "sfmtravels.co.in"];
export const Me = createContext(null);
export const useMe = () => useContext(Me);
export const can = (me, ...roles) => me.role === "admin" || roles.includes(me.role);

export async function api(path, { method = "GET", body } = {}) {
  const form = body instanceof FormData;
  const r = await fetch("/api" + path, { method, headers: body && !form ? { "Content-Type": "application/json" } : {}, body: body && !form ? JSON.stringify(body) : body });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/login" && path !== "/me") window.dispatchEvent(new Event("signed-out"));
  if (!r.ok) throw new Error(data.error || "The server could not be reached");
  return data;
}
export function useApi(path) {
  const [state, set] = useState({ data: null, error: "" });
  const latest = useRef(0);
  const load = useCallback(async () => {
    const n = ++latest.current; // ignore answers to an older search
    try { const data = await api(path); if (n === latest.current) set({ data, error: "" }); }
    catch (e) { if (n === latest.current) set((s) => ({ ...s, error: e.message })); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}
export const money = (minor, currency) => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-AE", { style: "currency", currency }).format((minor ?? 0) / 100);
export const minor = (v) => Math.round(Number(v) * 100);
export const day = (v) => (v ? new Date(v.length === 10 ? v + "T00:00" : v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
export const ago = (v) => { const m = Math.max(0, Math.floor((Date.now() - new Date(v)) / 6e4)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : plural(Math.floor(m / 1440), "day"); };
export const fields = (e) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)); };

/** Runs an action, showing its error and blocking double clicks. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn) => { if (busy) return; setBusy(true); setError(""); try { return await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return { busy, error, run };
}
export const toast = (text) => window.dispatchEvent(new CustomEvent("toast", { detail: text }));
export function Toaster() {
  const ref = useRef(), [text, setText] = useState("");
  useEffect(() => {
    let timer;
    const show = (e) => { setText(e.detail); ref.current.hidePopover?.(); ref.current.showPopover?.(); clearTimeout(timer); timer = setTimeout(() => { ref.current?.hidePopover?.(); setText(""); }, 3500); };
    window.addEventListener("toast", show);
    return () => { window.removeEventListener("toast", show); clearTimeout(timer); };
  }, []);
  return <div ref={ref} popover="manual" className="toast" role="status">{text}</div>; // a popover shows above open dialogs
}
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const Err = ({ children }) => (children ? <p className="error" role="alert">{children}</p> : null);
export const Tag = ({ children }) => <span className={`tag t-${children}`}>{children}</span>;
export const Field = ({ label, children, ...p }) => <label className="field"><span>{label}</span>{children ?? <input {...p} />}</label>;
export const Options = ({ of }) => of.map((o) => <option key={o}>{o}</option>);
export const Loading = ({ error }) => (error ? <Err>{error}</Err> : <p className="empty" role="status">Loading…</p>);
export const Empty = ({ children }) => <p className="empty">{children}</p>;
export function Modal({ title, onClose, wide, children }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className={wide ? "wide" : ""} onClose={onClose} aria-label={title}>
    <header><h2>{title}</h2><button type="button" className="ghost" onClick={() => ref.current.close()} aria-label="Close">✕</button></header>{children}
  </dialog>;
}
export function Pager({ page, total, set }) {
  return total > 100 ? <div className="row"><button disabled={page < 2} onClick={() => set(page - 1)}>Previous</button><span>Page {page} of {Math.ceil(total / 100)}</span><button disabled={page * 100 >= total} onClick={() => set(page + 1)}>Next</button></div> : null;
}
