import assert from "node:assert/strict";
import test from "node:test";
import {
  issueSignedSession,
  verifySignedSession,
} from "./session.service.js";

test("signed user sessions survive verification and enforce role/type", () => {
  process.env.NODE_ENV = "test";
  const issued = issueSignedSession("user", "user-123", 60_000);
  assert.equal(verifySignedSession(issued.token, "user")?.subject, "user-123");
  assert.equal(verifySignedSession(issued.token, "admin"), undefined);
});

test("expired and tampered signed sessions are rejected", () => {
  process.env.NODE_ENV = "test";
  const expired = issueSignedSession("admin", "admin@example.com", -1);
  assert.equal(verifySignedSession(expired.token, "admin"), undefined);

  const issued = issueSignedSession("admin", "admin@example.com", 60_000);
  const [payload, signature] = issued.token.split(".");
  const tamperedSignature = `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
  assert.equal(
    verifySignedSession(`${payload}.${tamperedSignature}`, "admin"),
    undefined
  );
});
