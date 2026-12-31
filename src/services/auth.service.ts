import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import type { StoredUserRecord } from "../types.js";

const KEY_LENGTH = 64;

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      KEY_LENGTH,
      { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      }
    );
  });
}

export async function hashPassword(
  password: string
): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16).toString("hex");
  const key = await deriveKey(password, salt);
  return { salt, hash: `scrypt$${key.toString("hex")}` };
}

export async function verifyPassword(
  password: string,
  user: StoredUserRecord
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (user.hash.startsWith("scrypt$")) {
    const storedHash = user.hash.slice("scrypt$".length);
    if (!/^[\da-f]{128}$/i.test(storedHash)) {
      return { valid: false, needsRehash: false };
    }
    const candidate = await deriveKey(password, user.salt);
    const expected = Buffer.from(storedHash, "hex");
    return {
      valid: timingSafeEqual(candidate, expected),
      needsRehash: false,
    };
  }

  const legacyHash = createHash("sha256")
    .update(`${user.salt}:${password}`)
    .digest();
  const storedHash = Buffer.from(user.hash, "hex");
  if (storedHash.length !== legacyHash.length) {
    return { valid: false, needsRehash: false };
  }
  return {
    valid: timingSafeEqual(legacyHash, storedHash),
    needsRehash: true,
  };
}

// ── Admin password (env-configured) ───────────────────────────────────────
// Preferred: ADMIN_PASSWORD_HASH="<saltHex>:scrypt$<hashHex>" (never store the
// plaintext). ADMIN_PASSWORD plaintext is accepted for backward compatibility.

export async function hashAdminPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await deriveKey(password, salt);
  return `${salt}:scrypt$${key.toString("hex")}`;
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const hashEnv = process.env.ADMIN_PASSWORD_HASH?.trim();
  if (hashEnv) {
    return verifyAdminPasswordHash(password, hashEnv);
  }
  const plain = process.env.ADMIN_PASSWORD;
  if (!plain) return false;
  const left = Buffer.from(password);
  const right = Buffer.from(plain);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function verifyAdminPasswordHash(
  password: string,
  passwordHash: string
): Promise<boolean> {
  const match = /^([\da-f]{32}):scrypt\$([\da-f]{128})$/i.exec(passwordHash.trim());
  if (!match) return false;
  const [, salt, hashHex] = match;
  const candidate = await deriveKey(password, salt);
  const expected = Buffer.from(hashHex, "hex");
  return timingSafeEqual(candidate, expected);
}
