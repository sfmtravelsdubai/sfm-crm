import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { rateLimit } from "express-rate-limit";
import { config } from "./config.js";
import { User } from "./models.js";

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const hash = (p) => bcrypt.hash(p, config.bcryptRounds);
const DUMMY = bcrypt.hashSync("no-such-user", config.bcryptRounds);
const cookie = { httpOnly: true, sameSite: "strict", secure: config.production, path: "/api" };

export const loginLimiter = rateLimit({ windowMs: 15 * 60e3, limit: 10, skipSuccessfulRequests: true, message: { error: "Too many attempts. Try again in 15 minutes." } });

const setSession = (res, u) => res.cookie("crm", jwt.sign({ sub: u.id, v: u.tokenVersion }, config.jwtSecret, { algorithm: "HS256", expiresIn: "12h" }), { ...cookie, maxAge: 12 * 3600e3 });

export async function login(req, res) {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") throw new HttpError(400, "Enter your username and password");
  const u = await User.findOne({ email: email.trim().toLowerCase(), active: true }).select("+passwordHash");
  const ok = await bcrypt.compare(password, u?.passwordHash ?? DUMMY); // same work either way, so timing does not reveal accounts
  if (!u || !ok) throw new HttpError(401, "Wrong username or password");
  setSession(res, u);
  res.json({ id: u.id, name: u.name, email: u.email, role: u.role });
}
export const logout = (_req, res) => res.clearCookie("crm", cookie).json({ ok: true });

export async function changePassword(req, res) {
  const { current, next } = req.body ?? {};
  if (typeof current !== "string" || typeof next !== "string" || next.length < 10 || next.length > 72) throw new HttpError(400, "The new password must be 10 to 72 characters");
  const u = await User.findById(req.user.id).select("+passwordHash");
  if (!(await bcrypt.compare(current, u.passwordHash))) throw new HttpError(400, "The current password is wrong");
  u.passwordHash = await hash(next);
  u.tokenVersion += 1; // signs out every other device
  await u.save();
  setSession(res, u);
  res.json({ ok: true });
}

export async function requireUser(req, _res, next) {
  let p;
  try { p = jwt.verify(req.cookies.crm ?? "", config.jwtSecret, { algorithms: ["HS256"] }); } catch { throw new HttpError(401, "Please log in"); }
  const u = await User.findById(p.sub);
  if (!u?.active || u.tokenVersion !== p.v) throw new HttpError(401, "Please log in");
  req.user = u;
  next();
}
export const allow = (...roles) => (req, _res, next) => {
  if (req.user.role !== "admin" && !roles.includes(req.user.role)) throw new HttpError(403, "Your role does not have access to this");
  next();
};
