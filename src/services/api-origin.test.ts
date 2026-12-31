import assert from "node:assert/strict";
import test from "node:test";
import { isAllowedAdminOrigin, isAllowedApiOrigin } from "./api-origin.js";

test("admin origins remain allowed when CORS_ORIGIN is customized", () => {
  const allowedOrigins = ["http://localhost:3000"];
  const localAdminOrigin = "http://admin.localhost:3000";

  assert.equal(isAllowedAdminOrigin(localAdminOrigin), true);
  assert.equal(
    isAllowedApiOrigin(localAdminOrigin, allowedOrigins, true),
    true
  );
  assert.equal(
    isAllowedApiOrigin(localAdminOrigin, allowedOrigins, false),
    false
  );
});

test("configured admin host is matched exactly", () => {
  assert.equal(
    isAllowedAdminOrigin("https://admin.example.com", "admin.example.com"),
    true
  );
  assert.equal(
    isAllowedAdminOrigin("https://admin.attacker.example", "admin.example.com"),
    false
  );
});
