import test from "node:test";
import assert from "node:assert/strict";
import { createOtpCode, verifyOtp } from "./otp.service.js";

test("generated OTPs are six digits and validate only with their matching digest", () => {
  const otp = createOtpCode();

  assert.match(otp.code, /^\d{6}$/);
  assert.notEqual(otp.hash, otp.code);
  assert.equal(verifyOtp(otp.code, otp.salt, otp.hash), true);
  const wrongCode = otp.code === "100000" ? "100001" : "100000";
  assert.equal(verifyOtp(wrongCode, otp.salt, otp.hash), false);
});
