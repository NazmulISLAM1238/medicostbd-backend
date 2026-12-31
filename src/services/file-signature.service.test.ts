import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_DOCUMENT_MIMES,
  verifyFileSignature,
} from "./file-signature.service.js";

test("accepts valid magic bytes for PDF, JPEG, PNG, WebP", () => {
  assert.equal(
    verifyFileSignature(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]), "application/pdf"),
    true
  );
  assert.equal(
    verifyFileSignature(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"),
    true
  );
  assert.equal(
    verifyFileSignature(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), "image/png"),
    true
  );
  assert.equal(
    verifyFileSignature(
      Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
      "image/webp"
    ),
    true
  );
  // RIFF container that is NOT WebP (e.g. AVI) must be rejected
  assert.equal(
    verifyFileSignature(
      Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20]),
      "image/webp"
    ),
    false
  );
});

test("rejects mismatched or disguised payloads", () => {
  // HTML/JS masquerading as an image
  const html = Uint8Array.from([0x3c, 0x68, 0x74, 0x6d, 0x6c]);
  assert.equal(verifyFileSignature(html, "image/png"), false);
  assert.equal(verifyFileSignature(html, "application/pdf"), false);
  // Too short / unknown mime
  assert.equal(verifyFileSignature(Uint8Array.from([0xff]), "image/jpeg"), false);
  assert.equal(
    verifyFileSignature(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "image/gif"),
    false
  );
});

test("allowed document mime list matches supported signatures", () => {
  for (const mime of ALLOWED_DOCUMENT_MIMES) {
    assert.ok(["application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp"].includes(mime));
  }
});
