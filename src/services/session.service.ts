import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type AuthSessionRole = "admin" | "user";

export interface SignedSessionPayload {
  role: AuthSessionRole;
  subject: string;
  expiresAt: number;
  nonce: string;
}

function getSessionSecret(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return Buffer.from(configured);
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be configured in production.");
  }
  return Buffer.from("medicostbd-development-session-secret");
}

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function sign(encodedPayload: string): Buffer {
  return createHmac("sha256", getSessionSecret())
    .update(encodedPayload)
    .digest();
}

export function issueSignedSession(
  role: AuthSessionRole,
  subject: string,
  ttlMs: number
): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + ttlMs;
  const payload: SignedSessionPayload = {
    role,
    subject,
    expiresAt,
    nonce: randomBytes(16).toString("base64url"),
  };
  const encodedPayload = encode(payload);
  const token = `${encodedPayload}.${sign(encodedPayload).toString("base64url")}`;
  return { token, expiresAt };
}

export function verifySignedSession(
  token: string,
  role: AuthSessionRole
): SignedSessionPayload | undefined {
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return undefined;
  const encodedPayload = token.slice(0, separator);
  const encodedSignature = token.slice(separator + 1);
  let signature: Buffer;
  let payload: SignedSessionPayload;
  try {
    signature = Buffer.from(encodedSignature, "base64url");
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as SignedSessionPayload;
  } catch {
    return undefined;
  }
  const expected = sign(encodedPayload);
  if (
    signature.length !== expected.length ||
    !timingSafeEqual(signature, expected)
  ) {
    return undefined;
  }
  if (
    payload.role !== role ||
    typeof payload.subject !== "string" ||
    !payload.subject ||
    !Number.isFinite(payload.expiresAt) ||
    payload.expiresAt <= Date.now()
  ) {
    return undefined;
  }
  return payload;
}
