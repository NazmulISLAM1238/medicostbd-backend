import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hashPassword, verifyPassword } from "./auth.service.js";
import type { StoredUserRecord } from "../types.js";

function userRecord(salt: string, hash: string): StoredUserRecord {
  return {
    id: "user-1",
    name: "Test User",
    phone: "01712345678",
    district: "ঢাকা",
    createdAt: new Date().toISOString(),
    info: {},
    salt,
    hash,
  };
}

test("scrypt password hashes validate without exposing credentials", async () => {
  const password = "SecurePass123";
  const credentials = await hashPassword(password);
  const user = userRecord(credentials.salt, credentials.hash);

  assert.notEqual(credentials.hash, password);
  assert.deepEqual(await verifyPassword(password, user), {
    valid: true,
    needsRehash: false,
  });
  assert.deepEqual(await verifyPassword("wrong-password", user), {
    valid: false,
    needsRehash: false,
  });
});

test("legacy browser hashes are verified and marked for rehash", async () => {
  const password = "LegacyPass123";
  const salt = "legacy-salt";
  const hash = createHash("sha256").update(`${salt}:${password}`).digest("hex");

  assert.deepEqual(await verifyPassword(password, userRecord(salt, hash)), {
    valid: true,
    needsRehash: true,
  });
});
