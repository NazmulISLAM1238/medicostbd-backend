/**
 * Server-side magic-byte verification for uploaded medical documents.
 * Never trust the client-supplied MIME type; check the actual bytes.
 */

export const ALLOWED_DOCUMENT_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

/**
 * Verifies file magic bytes against the claimed MIME type.
 * Returns false for empty/unknown payloads or mismatches.
 */
export function verifyFileSignature(bytes: Uint8Array, mime: string): boolean {
  if (!bytes || bytes.length < 4) return false;

  // PDF: %PDF (0x25 0x50 0x44 0x46)
  if (mime === "application/pdf") {
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    );
  }

  // JPEG: FF D8 FF
  if (mime === "image/jpeg" || mime === "image/jpg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  // PNG: 89 50 4E 47
  if (mime === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }

  // WebP: RIFF at 0 and WEBP at offset 8 (0x52 0x49 0x46 0x46 .... 0x57 0x45 0x42 0x50)
  if (mime === "image/webp") {
    if (bytes.length < 12) return false;
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }

  return false;
}
