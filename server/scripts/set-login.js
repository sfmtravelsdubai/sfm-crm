// Sets the email and password of the main (oldest) admin account. What you type for the password is not shown or stored as text.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import mongoose from "mongoose";
import { hash } from "../src/auth.js";
import { config } from "../src/config.js";
import { User } from "../src/models.js";

if (!process.stdin.isTTY) { console.error("Run this in a normal terminal window: npm run set-login"); process.exit(1); }
let muted = false;
const output = new Writable({ write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } });
const rl = createInterface({ input: process.stdin, output, terminal: true });
const ask = async (label, secret) => {
  const answer = rl.question(label); // prints the label straight away, before typing is hidden
  muted = secret;
  const v = await answer;
  muted = false; if (secret) process.stdout.write("\n");
  return v;
};
let problem = "";
try {
  await mongoose.connect(config.mongoUrl, { serverSelectionTimeoutMS: 5000 });
  const admin = await User.findOne({ role: "admin" }).sort("createdAt");
  if (!admin) throw new Error("There is no admin yet. Start the CRM once, then run this again.");
  const email = (await ask(`New email (Enter keeps ${admin.email}): `, false)).trim().toLowerCase() || admin.email;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That is not a valid email.");
  if (await User.exists({ email, _id: mongoose.trusted({ $ne: admin._id }) })) throw new Error("Another person already uses that email.");
  const password = await ask("New password (10 or more characters, hidden while typing): ", true);
  if (password.length < 10 || Buffer.byteLength(password) > 72) throw new Error("The password must be 10 to 72 characters.");
  if ((await ask("Type it again: ", true)) !== password) throw new Error("The two passwords are different.");
  admin.set({ email, passwordHash: await hash(password), active: true, tokenVersion: admin.tokenVersion + 1 });
  await admin.save();
  console.log(`Done. Log in with ${email} and your new password.`);
} catch (err) { problem = err.message; }
rl.close();
await mongoose.disconnect();
if (problem) { console.error(`Nothing was changed: ${problem}`); process.exit(1); }
