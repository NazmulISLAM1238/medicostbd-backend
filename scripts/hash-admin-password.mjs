#!/usr/bin/env node
/**
 * Generates an ADMIN_PASSWORD_HASH line for the backend .env file.
 *
 * Usage:
 *   npm run hash:admin -- your-strong-password
 *
 * Prints the ADMIN_EMAIL-independent hash line to stdout. Paste it into
 * backend/.env as ADMIN_PASSWORD_HASH=... and remove the plaintext
 * ADMIN_PASSWORD line. Never commit the .env file.
 */
import { randomBytes, scryptSync } from "node:crypto";

const password = process.argv.slice(2).join(" ").trim();
if (!password || password.length < 12) {
  console.error("Usage: npm run hash:admin -- <password of at least 12 characters>");
  process.exit(1);
}
const salt = randomBytes(16).toString("hex");
const key = scryptSync(password, salt, 64, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
console.log(`ADMIN_PASSWORD_HASH=${salt}:scrypt$${key.toString("hex")}`);
