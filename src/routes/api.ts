/**
 * MediCostBD Backend — REST API Routes (/api/*)
 * ===============================================
 * All endpoints serve & persist data from the Database Adapter
 * (MySQL / MongoDB / persistent JSON file fallback).
 */

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { dbAdapter } from "../db/db-adapter.js";
import {
  authenticateAdmin,
  buildAdminCapabilities,
  getAdminAccount,
  getAdminPermissions,
  type AdminPermission,
  type AdminRole,
} from "../services/admin-rbac.service.js";
import {
  normalizeHospitalRecord,
  normalizeMedicineRecord,
  parseAdminCsvImport,
  parseAdminFormInput,
  type AdminCatalogCategory,
} from "../services/admin-catalog.service.js";
import { hashPassword, verifyPassword } from "../services/auth.service.js";
import { getDemoCustomerLoginId } from "../services/demo-customer.service.js";
import {
  createOtpCode,
  isOtpSmsConfigured,
  sendOtpSms,
  verifyOtp,
} from "../services/otp.service.js";
import {
  analyzeSymptom,
  getMedicineInfo,
  healthChat,
  recommendHospitalTier,
  isAiConfigured,
  getAiConfig,
} from "../services/ai.service.js";
import {
  issueSignedSession,
  verifySignedSession,
} from "../services/session.service.js";
import {
  ALLOWED_DOCUMENT_MIMES,
  verifyFileSignature,
} from "../services/file-signature.service.js";
import { sonaliSimulationEnabled, isLocalHostname } from "./sonali-sim.js";
import type {
  Appointment,
  Bundle,
  Doctor,
  Hospital,
  MedicalDocument,
  Medicine,
  Order,
  StoredUserRecord,
} from "../types.js";

const router = Router();
const GUEST_ORDER_USER_ID = "guest";
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const USER_SESSION_COOKIE = "mc_user_session";
const ADMIN_SESSION_COOKIE = "mc_admin_session";
const REGISTRATION_OTP_TTL_MS = 5 * 60 * 1000;
const REGISTRATION_OTP_RESEND_MS = 60 * 1000;
const REGISTRATION_OTP_MAX_ATTEMPTS = 5;
const REGISTRATION_OTP_MAX_SENDS_PER_HOUR = 5;
const REGISTRATION_OTP_MAX_VERIFY_ATTEMPTS_PER_HOUR = 10;
const REGISTRATION_OTP_MAX_SENDS_PER_IP_PER_HOUR = 20;
const REGISTRATION_OTP_MAX_VERIFY_ATTEMPTS_PER_IP_PER_HOUR = 30;

interface PendingRegistration {
  name: string;
  phone: string;
  district: string;
  salt: string;
  passwordHash: string;
  otpSalt: string;
  otpHash: string;
  expiresAt: number;
  nextSendAt: number;
  attempts: number;
}

interface RateLimit {
  count: number;
  resetsAt: number;
}

const pendingRegistrations = new Map<string, PendingRegistration>();
const otpSendLimits = new Map<string, RateLimit>();
const otpVerifyLimits = new Map<string, RateLimit>();
const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURE_MAX = 10;
const AI_REQUEST_WINDOW_MS = 60 * 60 * 1000;
const AI_REQUEST_MAX = 30;
const loginFailureLimits = new Map<string, RateLimit>();
const loginAccountLimits = new Map<string, RateLimit>();
const LOGIN_ACCOUNT_MAX = 10;
const aiRequestLimits = new Map<string, RateLimit>();
const ORDER_CREATE_WINDOW_MS = 60 * 60 * 1000;
const ORDER_CREATE_MAX = 15;
const SSLCOMMERZ_INIT_MAX = 20;
const orderCreateLimits = new Map<string, RateLimit>();
const sslcommerzInitLimits = new Map<string, RateLimit>();
const sonaliInitLimits = new Map<string, RateLimit>();
const BUNDLE_CREATE_WINDOW_MS = 60 * 60 * 1000;
const BUNDLE_CREATE_MAX_PER_IP = 10;
const BUNDLE_REMINDER_PHONE_WINDOW_MS = 24 * 60 * 60 * 1000;
const BUNDLE_REMINDER_MAX_PER_PHONE = 3;
const bundleCreateLimits = new Map<string, RateLimit>();
const bundleReminderPhoneLimits = new Map<string, RateLimit>();
const BD_PHONE_PATTERN = /^01[3-9]\d{8}$/;

type Principal =
  | {
      role: "admin";
      email: string;
      adminRole: AdminRole;
      permissions: readonly AdminPermission[];
    }
  | { role: "user"; userId: string };

interface AuthenticatedRequest extends Request {
  principal?: Principal;
}

function getBearerToken(req: Request): string | undefined {
  const match = /^Bearer (.+)$/.exec(req.get("authorization") || "");
  const token = match?.[1]?.trim();
  return token || undefined;
}

function getUserSessionToken(req: Request): string | undefined {
  const cookie = req.get("cookie") || "";
  const entry = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${USER_SESSION_COOKIE}=`));
  const token = entry?.slice(USER_SESSION_COOKIE.length + 1);
  return token || undefined;
}

function getAdminSessionToken(req: Request): string | undefined {
  const bearerToken = getBearerToken(req);
  if (bearerToken) return bearerToken;
  const cookie = req.get("cookie") || "";
  const entry = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  const token = entry?.slice(ADMIN_SESSION_COOKIE.length + 1);
  return token || undefined;
}

function setAdminSessionCookie(res: Response, token: string, expiresAt: number) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${ADMIN_SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${maxAge}${secure}`
  );
}

function clearAdminSessionCookie(res: Response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${ADMIN_SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0${secure}`
  );
}

function setUserSessionCookie(res: Response, token: string, expiresAt: number) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${USER_SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=${maxAge}${secure}`
  );
}

function clearUserSessionCookie(res: Response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${USER_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api; Max-Age=0${secure}`
  );
}

function getPrincipal(req: Request): Principal | undefined {
  const adminToken = getAdminSessionToken(req);
  if (adminToken) {
    const adminSession = verifySignedSession(adminToken, "admin");
    if (adminSession) {
      const account = getAdminAccount(adminSession.subject);
      if (account) {
        return {
          role: "admin",
          email: account.email,
          adminRole: account.role,
          permissions: getAdminPermissions(account.role),
        };
      }
    }
  }

  const token = getUserSessionToken(req);
  if (!token) return undefined;
  const session = verifySignedSession(token, "user");
  return session ? { role: "user", userId: session.subject } : undefined;
}

function requireUser(req: Request, res: Response, next: NextFunction) {
  const principal = getPrincipal(req);
  if (!principal || principal.role !== "user") {
    res.status(401).json({ success: false, error: "User login required." });
    return;
  }
  (req as AuthenticatedRequest).principal = principal;
  next();
}

function requireUserOrAdmin(req: Request, res: Response, next: NextFunction) {
  const principal = getPrincipal(req);
  if (!principal) {
    res.status(401).json({ success: false, error: "Login required." });
    return;
  }
  (req as AuthenticatedRequest).principal = principal;
  next();
}

function publicUser(user: StoredUserRecord) {
  const { salt: _salt, hash: _hash, ...profile } = user;
  return profile;
}

function issueUserSession(userId: string) {
  const issued = issueSignedSession("user", userId, USER_SESSION_TTL_MS);
  return { userId, token: issued.token, expiresAt: issued.expiresAt };
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);
}

function getPublicOrigin(key: "PUBLIC_API_URL" | "PUBLIC_APP_URL"): string | undefined {
  const value = process.env[key];
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      (process.env.NODE_ENV === "production" && url.protocol !== "https:")
    ) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

function consumeOtpRateLimit(
  limits: Map<string, RateLimit>,
  req: Request,
  phone: string,
  phoneLimit: number,
  ipLimit: number,
  now: number
): boolean {
  for (const [entryKey, entry] of limits) {
    if (entry.resetsAt <= now) limits.delete(entryKey);
  }
  const keys = [
    { key: `phone:${phone}`, maxCount: phoneLimit },
    { key: `ip:${req.ip || "unknown"}`, maxCount: ipLimit },
  ];
  if (
    keys.some(({ key, maxCount }) => {
      const current = limits.get(key);
      return current && current.count >= maxCount && current.resetsAt > now;
    })
  ) {
    return false;
  }
  for (const { key } of keys) {
    const current = limits.get(key);
    if (current && current.resetsAt > now) current.count += 1;
    else limits.set(key, { count: 1, resetsAt: now + 60 * 60 * 1000 });
  }
  return true;
}

/** Sweep expired entries, then peek whether the key is at its limit. */
function isFixedWindowLimited(
  limits: Map<string, RateLimit>,
  key: string,
  maxCount: number,
  now: number
): boolean {
  for (const [entryKey, entry] of limits) {
    if (entry.resetsAt <= now) limits.delete(entryKey);
  }
  const current = limits.get(key);
  return Boolean(current && current.resetsAt > now && current.count >= maxCount);
}

/** Sweep expired entries, then count one hit; false once the limit is reached. */
function hitFixedWindow(
  limits: Map<string, RateLimit>,
  key: string,
  maxCount: number,
  windowMs: number,
  now: number
): boolean {
  if (isFixedWindowLimited(limits, key, maxCount, now)) return false;
  const current = limits.get(key);
  if (current && current.resetsAt > now) current.count += 1;
  else limits.set(key, { count: 1, resetsAt: now + windowMs });
  return true;
}

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

router.post("/auth/register", (_req, res) => {
  res.status(410).json({
    success: false,
    error: "মোবাইল নম্বর যাচাই করতে OTP নিন, তারপর অ্যাকাউন্ট তৈরি করুন।",
  });
});

router.post("/auth/register/request-otp", async (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const phone = cleanText(req.body?.phone, 20).replace(/[\s\-+]/g, "").replace(/^88/, "");
  const district = cleanText(req.body?.district, 40);
  const password = req.body?.password;

  if (name.length < 2 || !BD_PHONE_PATTERN.test(phone) || !district) {
    res.status(400).json({ success: false, error: "সঠিক নাম, মোবাইল নম্বর ও জেলা দিন।" });
    return;
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128 || /^\s+$/.test(password)) {
    res.status(400).json({ success: false, error: "পাসওয়ার্ড কমপক্ষে 8 অক্ষরের হতে হবে।" });
    return;
  }

  try {
    if (!isOtpSmsConfigured()) {
      res.status(503).json({
        success: false,
        error: "SMS OTP সেবা এখনো কনফিগার করা হয়নি।",
      });
      return;
    }
    if (await dbAdapter.getUserByPhone(phone)) {
      res.status(409).json({ success: false, error: "এই মোবাইল নম্বরে আগেই অ্যাকাউন্ট রয়েছে। লগইন করুন।" });
      return;
    }

    const now = Date.now();
    const existing = pendingRegistrations.get(phone);
    if (existing && existing.expiresAt <= now) pendingRegistrations.delete(phone);
    const pending = pendingRegistrations.get(phone);
    if (pending && pending.nextSendAt > now) {
      res.status(429).json({
        success: false,
        error: "নতুন OTP পাঠানোর আগে এক মিনিট অপেক্ষা করুন।",
      });
      return;
    }
    if (
      !consumeOtpRateLimit(
        otpSendLimits,
        req,
        phone,
        REGISTRATION_OTP_MAX_SENDS_PER_HOUR,
        REGISTRATION_OTP_MAX_SENDS_PER_IP_PER_HOUR,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "OTP পাঠানোর সীমা অতিক্রম হয়েছে। এক ঘণ্টা পরে আবার চেষ্টা করুন।",
      });
      return;
    }

    const otp = createOtpCode();
    const credentials = await hashPassword(password);
    await sendOtpSms(phone, otp.code);
    pendingRegistrations.set(phone, {
      name,
      phone,
      district,
      salt: credentials.salt,
      passwordHash: credentials.hash,
      otpSalt: otp.salt,
      otpHash: otp.hash,
      expiresAt: now + REGISTRATION_OTP_TTL_MS,
      nextSendAt: now + REGISTRATION_OTP_RESEND_MS,
      attempts: 0,
    });
    res.status(202).json({
      success: true,
      message: "আপনার মোবাইল নম্বরে OTP পাঠানো হয়েছে।",
    });
  } catch (err) {
    console.error("[Auth] Could not send registration OTP.", err);
    res.status(503).json({
      success: false,
      error: "OTP পাঠানো যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।",
    });
  }
});

router.post("/auth/register/resend-otp", async (req, res) => {
  const phone = cleanText(req.body?.phone, 20).replace(/[\s\-+]/g, "").replace(/^88/, "");
  if (!BD_PHONE_PATTERN.test(phone)) {
    res.status(400).json({ success: false, error: "সঠিক মোবাইল নম্বর দিন।" });
    return;
  }

  const now = Date.now();
  const pending = pendingRegistrations.get(phone);
  if (!pending || pending.expiresAt <= now) {
    pendingRegistrations.delete(phone);
    res.status(400).json({
      success: false,
      error: "নিবন্ধনের তথ্য পাওয়া যায়নি। আবার অ্যাকাউন্ট তৈরির ফর্ম পূরণ করুন।",
    });
    return;
  }
  if (pending.nextSendAt > now) {
    res.status(429).json({
      success: false,
      error: "নতুন OTP পাঠানোর আগে এক মিনিট অপেক্ষা করুন।",
    });
    return;
  }

  try {
    if (!isOtpSmsConfigured()) {
      res.status(503).json({
        success: false,
        error: "SMS OTP সেবা এখনো কনফিগার করা হয়নি।",
      });
      return;
    }
    if (
      !consumeOtpRateLimit(
        otpSendLimits,
        req,
        phone,
        REGISTRATION_OTP_MAX_SENDS_PER_HOUR,
        REGISTRATION_OTP_MAX_SENDS_PER_IP_PER_HOUR,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "OTP পাঠানোর সীমা অতিক্রম হয়েছে। এক ঘণ্টা পরে আবার চেষ্টা করুন।",
      });
      return;
    }

    const otp = createOtpCode();
    await sendOtpSms(phone, otp.code);
    pending.otpSalt = otp.salt;
    pending.otpHash = otp.hash;
    pending.expiresAt = now + REGISTRATION_OTP_TTL_MS;
    pending.nextSendAt = now + REGISTRATION_OTP_RESEND_MS;
    pending.attempts = 0;
    res.status(202).json({
      success: true,
      message: "নতুন OTP পাঠানো হয়েছে।",
    });
  } catch (err) {
    console.error("[Auth] Could not resend registration OTP.", err);
    res.status(503).json({
      success: false,
      error: "OTP পাঠানো যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।",
    });
  }
});

router.post("/auth/register/verify-otp", async (req, res) => {
  const phone = cleanText(req.body?.phone, 20).replace(/[\s\-+]/g, "").replace(/^88/, "");
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!BD_PHONE_PATTERN.test(phone) || !/^\d{6}$/.test(code)) {
    res.status(400).json({ success: false, error: "সঠিক মোবাইল নম্বর ও ৬ সংখ্যার OTP দিন।" });
    return;
  }

  const now = Date.now();
  if (
    !consumeOtpRateLimit(
      otpVerifyLimits,
      req,
      phone,
      REGISTRATION_OTP_MAX_VERIFY_ATTEMPTS_PER_HOUR,
      REGISTRATION_OTP_MAX_VERIFY_ATTEMPTS_PER_IP_PER_HOUR,
      now
    )
  ) {
    res.status(429).json({
      success: false,
      error: "OTP যাচাইয়ের সীমা অতিক্রম হয়েছে। এক ঘণ্টা পরে আবার চেষ্টা করুন।",
    });
    return;
  }

  const pending = pendingRegistrations.get(phone);
  if (!pending || pending.expiresAt <= now) {
    pendingRegistrations.delete(phone);
    res.status(400).json({
      success: false,
      error: "OTP মেয়াদ শেষ হয়েছে। নতুন OTP নিন।",
    });
    return;
  }
  if (pending.attempts >= REGISTRATION_OTP_MAX_ATTEMPTS) {
    pendingRegistrations.delete(phone);
    res.status(429).json({
      success: false,
      error: "অনেকবার ভুল OTP দেওয়া হয়েছে। নতুন OTP নিন।",
    });
    return;
  }

  pending.attempts += 1;
  if (!verifyOtp(code, pending.otpSalt, pending.otpHash)) {
    res.status(400).json({ success: false, error: "OTP সঠিক নয়। আবার চেষ্টা করুন।" });
    return;
  }
  pendingRegistrations.delete(phone);

  try {
    if (await dbAdapter.getUserByPhone(phone)) {
      res.status(409).json({
        success: false,
        error: "এই মোবাইল নম্বরে আগেই অ্যাকাউন্ট রয়েছে। লগইন করুন।",
      });
      return;
    }

    const user: StoredUserRecord = {
      id: randomUUID(),
      name: pending.name,
      phone: pending.phone,
      district: pending.district,
      createdAt: new Date().toISOString(),
      info: {},
      salt: pending.salt,
      hash: pending.passwordHash,
    };
    await dbAdapter.upsertUser(user);
    const issued = issueUserSession(user.id);
    setUserSessionCookie(res, issued.token, issued.expiresAt);
    res.status(201).json({
      success: true,
      data: {
        user: publicUser(user),
        session: { userId: issued.userId, expiresAt: issued.expiresAt },
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "অ্যাকাউন্ট তৈরি করা যায়নি।",
    });
  }
});

router.post("/auth/login", async (req, res) => {
  const now = Date.now();
  const ipKey = `login:${clientIp(req)}`;
  if (isFixedWindowLimited(loginFailureLimits, ipKey, LOGIN_FAILURE_MAX, now)) {
    res.status(429).json({
      success: false,
      error: "অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। ১৫ মিনিট পরে আবার চেষ্টা করুন।",
    });
    return;
  }
  const phone = cleanText(req.body?.phone, 20).replace(/[\s\-+]/g, "").replace(/^88/, "");
  const accountKey = `login-acct:${phone || cleanText(req.body?.demoId, 40).toLowerCase()}`;
  if (accountKey !== "login-acct:" && isFixedWindowLimited(loginAccountLimits, accountKey, LOGIN_ACCOUNT_MAX, now)) {
    res.status(429).json({
      success: false,
      error: "এই অ্যাকাউন্টে অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। ১৫ মিনিট পরে আবার চেষ্টা করুন।",
    });
    return;
  }
  const demoId = cleanText(req.body?.demoId, 40);
  const password = req.body?.password;
  const isDemoLogin = Boolean(
    demoId &&
      demoId === getDemoCustomerLoginId() &&
      /^[A-Z0-9][A-Z0-9_-]{2,31}$/i.test(demoId)
  );
  if ((!BD_PHONE_PATTERN.test(phone) && !isDemoLogin) || typeof password !== "string") {
    if (
      demoId &&
      /^[A-Z0-9][A-Z0-9_-]{2,31}$/i.test(demoId) &&
      !getDemoCustomerLoginId()
    ) {
      res.status(503).json({
        success: false,
        error: "Demo login is not configured. Set DEMO_CUSTOMER_PHONE and DEMO_CUSTOMER_PASSWORD on the backend.",
      });
      return;
    }
    res.status(400).json({
      success: false,
      error: "সঠিক মোবাইল নম্বর ও পাসওয়ার্ড দিন।",
    });
    return;
  }

  try {
    const user = isDemoLogin
      ? await dbAdapter.getUserById("demo-customer")
      : await dbAdapter.getUserByPhone(phone);
    if (user?.id === "demo-customer" && !isDemoLogin) {
      res.status(401).json({
        success: false,
        error: "ডেমো অ্যাকাউন্টে প্রবেশ করতে ডেমো আইডি ব্যবহার করুন।",
      });
      return;
    }
    const verification = user ? await verifyPassword(password, user) : undefined;
    if (!user || !verification?.valid) {
      hitFixedWindow(
        loginFailureLimits,
        ipKey,
        LOGIN_FAILURE_MAX,
        LOGIN_FAILURE_WINDOW_MS,
        now,
      );
      if (accountKey !== "login-acct:") {
        hitFixedWindow(
          loginAccountLimits,
          accountKey,
          LOGIN_ACCOUNT_MAX,
          LOGIN_FAILURE_WINDOW_MS,
          now,
        );
      }
      res.status(401).json({
        success: false,
        error: "মোবাইল নম্বর বা পাসওয়ার্ড সঠিক নয়।",
      });
      return;
    }
    loginFailureLimits.delete(ipKey);
    loginAccountLimits.delete(accountKey);

    if (verification.needsRehash) {
      const credentials = await hashPassword(password);
      await dbAdapter.upsertUser({ ...user, ...credentials });
    }

    const issued = issueUserSession(user.id);
    setUserSessionCookie(res, issued.token, issued.expiresAt);
    res.json({
      success: true,
      data: {
        user: publicUser(user),
        session: { userId: issued.userId, expiresAt: issued.expiresAt },
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "লগইন করা যায়নি।",
    });
  }
});

router.get("/auth/me", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const user = await dbAdapter.getUserById(userId);
    if (!user) {
      res.status(401).json({ success: false, error: "অ্যাকাউন্ট পাওয়া যায়নি।" });
      return;
    }
    res.json({ success: true, data: publicUser(user) });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "অ্যাকাউন্ট যাচাই করা যায়নি।",
    });
  }
});

router.patch("/auth/profile", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const existing = await dbAdapter.getUserById(userId);
    if (!existing) {
      res.status(404).json({ success: false, error: "অ্যাকাউন্ট পাওয়া যায়নি।" });
      return;
    }
    const info = req.body?.info;
    const safeInfo =
      info && typeof info === "object" && !Array.isArray(info)
        ? Object.fromEntries(
            Object.entries(info)
              .filter(([key, value]) => ["bloodGroup", "gender", "age", "height", "weight", "allergies", "conditions", "emergency"].includes(key) && typeof value === "string")
              .map(([key, value]) => [key, cleanText(value, 120)])
          )
        : existing.info;
    const updated: StoredUserRecord = {
      ...existing,
      name: cleanText(req.body?.name, 80) || existing.name,
      district: cleanText(req.body?.district, 40) || existing.district,
      photo: typeof req.body?.photo === "string" ? req.body.photo.slice(0, 500_000) : existing.photo,
      setupDone: typeof req.body?.setupDone === "boolean" ? req.body.setupDone : existing.setupDone,
      info: safeInfo,
    };
    await dbAdapter.upsertUser(updated);
    res.json({ success: true, data: publicUser(updated) });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "প্রোফাইল আপডেট করা যায়নি।",
    });
  }
});

router.delete("/auth/profile", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const user = await dbAdapter.getUserById(userId);
    if (!user) {
      res.status(404).json({ success: false, error: "অ্যাকাউন্ট পাওয়া যায়নি।" });
      return;
    }

    // Cascade: remove the user's medical vault documents before deleting the account.
    await dbAdapter.deleteDocumentsForUser(userId);
    await dbAdapter.deleteOrdersForUser(userId);
    await dbAdapter.deleteAppointmentsForUser(userId);
    await dbAdapter.deleteBundlesForUser(userId);
    await dbAdapter.deleteRxVerificationsForUser(userId);
    await dbAdapter.deleteUser(userId);
    clearUserSessionCookie(res);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "অ্যাকাউন্ট মুছে ফেলা যায়নি।",
    });
  }
});

router.post("/auth/logout", (_req, res) => {
  clearUserSessionCookie(res);
  res.json({ success: true });
});

function hasValidHospitalRecord(
  value: unknown,
  requireId?: true
): value is Hospital;
function hasValidHospitalRecord(
  value: unknown,
  requireId: false
): value is Hospital | Omit<Hospital, "id">;
function hasValidHospitalRecord(value: unknown, requireId = true): value is Hospital {
  if (!value || typeof value !== "object") return false;
  const hospital = value as Record<string, unknown>;
  const location = hospital.location;
  const departments = hospital.departments;
  const services = hospital.services;
  if (location !== undefined && (!location || typeof location !== "object")) return false;
  const address = location as Record<string, unknown> | undefined;
  return (
    ((!requireId || hospital.id !== undefined) &&
      (hospital.id === undefined ||
        (Number.isInteger(hospital.id) && Number(hospital.id) > 0))) &&
    ["gov", "mid", "prem"].includes(String(hospital.tier)) &&
    ["name", "dist", "type", "addr", "phone"].every(
      (field) => typeof hospital[field] === "string" && (hospital[field] as string).trim().length > 0
    ) &&
    ["city", "upazila", "thana", "area", "road", "building", "landmark", "postalCode", "mapUrl"].every(
      (field) => address?.[field] === undefined ||
        (typeof address[field] === "string" && (address[field] as string).trim().length > 0)
    ) &&
    ["cabin"].every(
      (field) => typeof hospital[field] === "number" && Number.isFinite(hospital[field]) && Number(hospital[field]) >= 0
    ) &&
    ["icu", "nicu", "ccu", "ward"].every(
      (field) => hospital[field] === undefined ||
        (typeof hospital[field] === "number" && Number.isFinite(hospital[field]) && Number(hospital[field]) >= 0)
    ) &&
    (departments === undefined ||
      (Array.isArray(departments) &&
        departments.every((department) => typeof department === "string" && department.trim().length > 0))) &&
    (services === undefined ||
      (Array.isArray(services) &&
        services.every((service) => {
      if (!service || typeof service !== "object") return false;
      const item = service as Record<string, unknown>;
      return (
        ["id", "name", "category", "unit"].every(
          (field) => typeof item[field] === "string" && (item[field] as string).trim().length > 0
        ) &&
        typeof item.price === "number" &&
        Number.isFinite(item.price) &&
        item.price >= 0 &&
        (item.discountPercent === undefined ||
          (typeof item.discountPercent === "number" &&
            Number.isFinite(item.discountPercent) &&
            item.discountPercent >= 0 &&
            item.discountPercent <= 100))
      );
        })))
  );
}

function sanitizeDoctorSerialPhones(doctor: Doctor): Doctor;
function sanitizeDoctorSerialPhones(
  doctor: Omit<Doctor, "id">
): Omit<Doctor, "id">;
function sanitizeDoctorSerialPhones(
  doctor: Doctor | Omit<Doctor, "id">
): Doctor | Omit<Doctor, "id"> {
  if (doctor.serialPhones === undefined) return doctor;
  if (
    !Array.isArray(doctor.serialPhones) ||
    !doctor.serialPhones.every((phone) => typeof phone === "string")
  ) {
    throw new Error("সিরিয়াল যোগাযোগ নম্বরের তালিকা সঠিক নয়।");
  }
  return {
    ...doctor,
    serialPhones: Array.from(
      new Set(doctor.serialPhones.map((phone) => cleanText(phone, 60)).filter(Boolean))
    ),
  };
}

function hasValidDoctorRecord(
  value: unknown,
  requireId?: true
): value is Doctor;
function hasValidDoctorRecord(
  value: unknown,
  requireId: false
): value is Doctor | Omit<Doctor, "id">;
function hasValidDoctorRecord(value: unknown, requireId = true): value is Doctor {
  if (!value || typeof value !== "object") return false;
  const doctor = value as Record<string, unknown>;
  const serialPhones = doctor.serialPhones;
  return (
    ((!requireId || doctor.id !== undefined) &&
      (doctor.id === undefined ||
        (Number.isInteger(doctor.id) && Number(doctor.id) > 0))) &&
    Number.isInteger(doctor.hospId) &&
    Number(doctor.hospId) > 0 &&
    ["name", "deg", "dept", "hosp", "dist", "time", "status", "bmdcReg"].every(
      (field) => typeof doctor[field] === "string" && (doctor[field] as string).trim().length > 0
    ) &&
    typeof doctor.fee === "number" &&
    Number.isFinite(doctor.fee) &&
    doctor.fee >= 0 &&
    Array.isArray(serialPhones) &&
    serialPhones.length > 0 &&
    serialPhones.every((phone) => typeof phone === "string" && phone.trim().length > 0)
  );
}

function hasValidMedicineRecord(
  value: unknown,
  requireId?: true
): value is Medicine;
function hasValidMedicineRecord(
  value: unknown,
  requireId: false
): value is Medicine | Omit<Medicine, "id">;
function hasValidMedicineRecord(value: unknown, requireId = true): value is Medicine {
  if (!value || typeof value !== "object") return false;
  const medicine = value as Record<string, unknown>;
  return (
    ((!requireId || medicine.id !== undefined) &&
      (medicine.id === undefined ||
        (Number.isInteger(medicine.id) && Number(medicine.id) > 0))) &&
    ["name", "generic", "company", "category", "unit", "icon"].every(
      (field) =>
        typeof medicine[field] === "string" &&
        (medicine[field] as string).trim().length > 0
    ) &&
    ["mrp", "price"].every(
      (field) =>
        typeof medicine[field] === "number" &&
        Number.isFinite(medicine[field]) &&
        Number(medicine[field]) >= 0
    ) &&
    typeof medicine.rx === "boolean"
  );
}

// ── 1. Database Status & Full Catalog ─────────────────────────────────────

router.get("/catalog", async (_req, res) => {
  try {
    const data = await dbAdapter.getFullCatalog();
    res.json({
      success: true,
      data,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডাটাবেস থেকে ক্যাটালগ লোড করা যায়নি।",
    });
  }
});

// ── 2. Hospitals ──────────────────────────────────────────────────────────

router.get("/hospitals", async (req, res) => {
  try {
    const hospitals = await dbAdapter.getHospitals();
    const { district, tier, upazila, thana, area } = req.query;
    const filtered = hospitals.filter(
      (h) =>
        (!district || h.dist === String(district)) &&
        (!tier || h.tier === String(tier)) &&
        (!upazila ||
          h.location?.upazila === String(upazila) ||
          h.location?.thana === String(upazila)) &&
        (!thana || h.location?.thana === String(thana)) &&
        (!area ||
          h.location?.area === String(area) ||
          (!h.location?.area && h.addr === String(area)))
    );
    res.json({ success: true, data: filtered });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "হাসপাতালের তথ্য লোড করা যায়নি।",
    });
  }
});

router.get("/hospitals/:id", async (req, res) => {
  try {
    const hospitals = await dbAdapter.getHospitals();
    const found = hospitals.find((h) => h.id === Number(req.params.id));
    if (!found) {
      res.status(404).json({ success: false, error: "হাসপাতাল পাওয়া যায়নি।" });
      return;
    }
    res.json({ success: true, data: found });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "হাসপাতালের তথ্য লোড করা যায়নি।",
    });
  }
});

// ── 3. Doctors ────────────────────────────────────────────────────────────

router.get("/doctors", async (req, res) => {
  try {
    const doctors = await dbAdapter.getDoctors();
    const { hospId, dept, district } = req.query;
    const filtered = doctors.filter(
      (d) =>
        (!hospId || d.hospId === Number(hospId)) &&
        (!dept || d.dept === String(dept)) &&
        (!district || d.dist === String(district))
    );
    res.json({ success: true, data: filtered });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডাক্তারদের তালিকা লোড করা যায়নি।",
    });
  }
});

// ── 4. Pharmacy Medicines ─────────────────────────────────────────────────

router.get("/medicines", async (req, res) => {
  try {
    const medicines = await dbAdapter.getMedicines();
    const { category } = req.query;
    const filtered = category
      ? medicines.filter((m) => m.category === String(category))
      : medicines;
    res.json({ success: true, data: filtered });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ওষুধের তালিকা লোড করা যায়নি।",
    });
  }
});

// ── 5. Symptom Knowledge Base ─────────────────────────────────────────────

router.get("/knowledge-base", async (_req, res) => {
  try {
    const data = await dbAdapter.getKnowledgeBase();
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "লক্ষণ ডাটাবেস লোড করা যায়নি।",
    });
  }
});

/**
 * Removes the internal gateway session token before an order leaves the API.
 * The token is needed only for server-to-server verification and must never
 * reach the browser or an admin client.
 */
function publicOrder<T extends Order>(order: T | undefined): T | undefined {
  if (!order) return order;
  const { paymentSessionToken: _discard, ...rest } = order;
  return rest as T;
}

// ── Online payment gateways (shared helpers) ──────────────────────────────

const ONLINE_GATEWAY_MIN_TOTAL = 10;
const ONLINE_GATEWAY_MAX_TOTAL = 500000;

/**
 * Optional channel hint sent by the customer at checkout (e.g. "bkash").
 * Only lowercase alphanumeric ids with dashes are accepted; anything else is
 * dropped so a malicious client cannot smuggle extra gateway parameters.
 */
function cleanChannelId(value: unknown): string | undefined {
  const channel = cleanText(value, 40).toLowerCase();
  return /^[a-z0-9-]{1,40}$/.test(channel) ? channel : undefined;
}

/**
 * SSLCommerz `multi_card_name` selectors documented at developer.sslcommerz.com.
 * Anything not listed here is intentionally omitted so the gateway shows the
 * full payment page instead of an invalid selector.
 */
const SSLCOMMERZ_CHANNEL_MAP: Record<string, string> = {
  // Card family aliases (documented group selectors)
  visa: "visacard",
  mastercard: "mastercard",
  amex: "amexcard",
  unionpay: "othercard",
  nexus: "othercard",
  dinersclub: "othercard",
  qcash: "othercard",
  // Mobile banking — "bkash" is a documented individual gateway;
  // the rest use the documented group alias
  bkash: "bkash",
  nagad: "mobilebank",
  rocket: "mobilebank",
  upay: "mobilebank",
  "st-pay": "mobilebank",
  "rupali-cash": "mobilebank",
  mycash: "mobilebank",
  mcash: "mobilebank",
  tapnpay: "mobilebank",
  "pathao-pay": "mobilebank",
  // E-wallets — no documented individual tokens, show mobile banking page
  okwallet: "mobilebank",
  ipay: "mobilebank",
  islamicwallet: "mobilebank",
  dmoney: "mobilebank",
  // Internet banking — "ibbl" and "city" are documented individual gateways
  mtb: "internetbank",
  bankasia: "internetbank",
  citytouch: "city",
  islamibank: "ibbl",
  "other-banks": "internetbank",
};

// ── 6. Pharmacy Orders & Payment ──────────────────────────────────────────

async function validateAndSettleSslCommerzPayment(
  body: unknown
): Promise<Order | undefined> {
  const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (!storeId || !storePassword) {
    throw new Error("SSLCommerz credentials are not configured.");
  }

  const payload =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const orderId = cleanText(payload.value_a, 64);
  const order = await dbAdapter.getOrderById(orderId);
  if (!order || order.payment !== "sslcommerz") return undefined;
  if (order.status === "paid") return order;

  const valId = cleanText(payload.val_id, 120);
  const tranId = cleanText(payload.tran_id, 120);
  if (!valId || !tranId || tranId !== order.paymentSessionToken) return undefined;

  const sandbox = process.env.SSLCOMMERZ_SANDBOX === "true";
  const gatewayHost = sandbox
    ? "https://sandbox.sslcommerz.com"
    : "https://securepay.sslcommerz.com";
  const query = new URLSearchParams({
    val_id: valId,
    store_id: storeId,
    store_passwd: storePassword,
    format: "json",
  });
  const validationResponse = await fetch(
    `${gatewayHost}/validator/api/validationserverAPI.php?${query.toString()}`,
    { signal: AbortSignal.timeout(15000) }
  );
  if (!validationResponse.ok) {
    throw new Error(`SSLCommerz validation returned HTTP ${validationResponse.status}`);
  }
  const validation = (await validationResponse.json()) as {
    status?: string;
    tran_id?: string;
    amount?: string;
    currency?: string;
    currency_type?: string;
    bank_tran_id?: string;
    value_a?: string;
    card_type?: string;
    card_issuer?: string;
  };
  const currency = (validation.currency ?? validation.currency_type ?? "").toUpperCase();
  if (
    !["VALID", "VALIDATED"].includes(validation.status ?? "") ||
    validation.tran_id !== order.paymentSessionToken ||
    validation.value_a !== order.id ||
    Number(validation.amount) !== order.total ||
    currency !== "BDT"
  ) {
    return undefined;
  }

  return dbAdapter.upsertOrder({
    ...order,
    status: "paid",
    paidAt: new Date().toISOString(),
    trxId: cleanText(validation.bank_tran_id, 64) || tranId,
    senderBank: cleanText(validation.card_type ?? validation.card_issuer, 80) || undefined,
  });
}

async function clearPendingSslCommerzSession(body: unknown): Promise<string> {
  const payload =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const orderId = cleanText(payload.value_a, 64);
  const tranId = cleanText(payload.tran_id, 120);
  const order = await dbAdapter.getOrderById(orderId);
  if (
    order &&
    order.payment === "sslcommerz" &&
    order.status === "unpaid" &&
    tranId &&
    order.paymentSessionToken === tranId
  ) {
    await dbAdapter.upsertOrder({ ...order, paymentSessionToken: undefined });
  }
  return orderId;
}

router.get("/orders", requireUserOrAdmin, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal!;
    if (
      principal.role === "admin" &&
      !principal.permissions.includes("orders:read")
    ) {
      res.status(403).json({ success: false, error: "এই কাজের অনুমতি আপনার নেই।" });
      return;
    }
    const userId =
      principal.role === "admin"
        ? req.query.userId
          ? String(req.query.userId)
          : undefined
        : principal.userId;
    const orders = await dbAdapter.getOrders(userId);
    res.json({ success: true, data: orders.map((o) => publicOrder(o)) });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "অর্ডারের তালিকা লোড করা যায়নি।",
    });
  }
});

router.get("/orders/:id", async (req, res) => {
  try {
    const found = await dbAdapter.getOrderById(req.params.id);
    const principal = getPrincipal(req);
    if (
      principal?.role === "admin" &&
      !principal.permissions.includes("orders:read")
    ) {
      res.status(403).json({ success: false, error: "এই কাজের অনুমতি আপনার নেই।" });
      return;
    }
    if (
      !found ||
      (found.userId !== GUEST_ORDER_USER_ID &&
        (!principal ||
          (principal.role === "user" && found.userId !== principal.userId)))
    ) {
      res.status(404).json({ success: false, error: "অর্ডার পাওয়া যায়নি।" });
      return;
    }
    res.json({ success: true, data: publicOrder(found) });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "অর্ডারের তথ্য লোড করা যায়নি।",
    });
  }
});

router.post("/orders", async (req, res) => {
  const now = Date.now();
  const ipKey = `order-create:${clientIp(req)}`;
  if (isFixedWindowLimited(orderCreateLimits, ipKey, ORDER_CREATE_MAX, now)) {
    res.status(429).json({ success: false, error: "অনেকগুলো অর্ডার তৈরি করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।" });
    return;
  }
  try {
    hitFixedWindow(orderCreateLimits, ipKey, ORDER_CREATE_MAX, ORDER_CREATE_WINDOW_MS, now);
    const principal = getPrincipal(req);
    const input = req.body as Order;
    if (
      input.payment !== "cod" &&
      input.payment !== "sslcommerz" &&
      input.payment !== "sonali"
    ) {
      res.status(400).json({ success: false, error: "বৈধ পেমেন্ট পদ্ধতি নির্বাচন করুন।" });
      return;
    }
    const requestedItems = Array.isArray(input.items) ? input.items : [];
    if (
      requestedItems.length === 0 ||
      requestedItems.length > 50 ||
      requestedItems.some((item) => !item || typeof item !== "object")
    ) {
      res.status(400).json({ success: false, error: "অর্ডারের আইটেম সঠিক নয়।" });
      return;
    }
    const medicines = await dbAdapter.getMedicines();
    const medicinesById = new Map<number, Medicine>();
    for (const medicine of medicines) {
      if (!medicinesById.has(medicine.id)) medicinesById.set(medicine.id, medicine);
    }
    const items = requestedItems.map((item) => {
      const medicine = medicinesById.get(Number(item.id));
      const quantity = Number(item.qty);
      if (!medicine || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return null;
      }
      return {
        id: medicine.id,
        name: medicine.name,
        unit: medicine.unit,
        price: medicine.price,
        mrp: medicine.mrp,
        qty: quantity,
        rx: false,
        rxVerifiedId: undefined,
        rxBmdc: undefined,
      };
    });
    if (!items.length || items.some((item) => !item)) {
      res.status(400).json({ success: false, error: "অর্ডারের ওষুধ বা পরিমাণ সঠিক নয়।" });
      return;
    }
    const district = cleanText(input.district, 40) || "ঢাকা";
    const subtotal = items.reduce((sum, item) => sum + item!.price * item!.qty, 0);
    const zones = await dbAdapter.getDeliveryZones();
    if (zones.length === 0) {
      res.status(503).json({ success: false, error: "ডেলিভারি চার্জ এখনো কনফিগার করা হয়নি। অ্যাডমিনের সাথে যোগাযোগ করুন।" });
      return;
    }
    const zoneFee = zones.find((z) => z.district === district)?.fee;
    const delivery = zoneFee ?? Math.max(...zones.map((z) => z.fee));
    const total = subtotal + delivery;
    if (
      (input.payment === "sslcommerz" || input.payment === "sonali") &&
      (total < 10 || total > 500000)
    ) {
      res.status(400).json({
        success: false,
        error: "গেটওয়েতে ১০ থেকে ৫,০০,০০০ টাকার মধ্যে পেমেন্ট করা যাবে।",
      });
      return;
    }
    const phone = cleanText(input.phone, 20).replace(/[\s\-+]/g, "").replace(/^88/, "");
    const saved: Order = {
      rxConfirmed: false,
      id: randomUUID(),
      userId:
        principal?.role === "user"
          ? principal.userId
          : GUEST_ORDER_USER_ID,
      name: cleanText(input.name, 80),
      phone,
      address: cleanText(input.address, 200),
      district,
      payment: input.payment,
      items: items as NonNullable<Order["items"]>,
      subtotal,
      delivery,
      total,
      date: new Date().toISOString(),
      status: input.payment === "cod" ? "placed" : "unpaid",
      paidAt: undefined,
      trxId: undefined,
      senderBank: undefined,
      paymentSessionToken: undefined,
    };
    if (
      saved.name.length < 2 ||
      !BD_PHONE_PATTERN.test(saved.phone) ||
      saved.address.length < 5
    ) {
      res.status(400).json({ success: false, error: "অর্ডারের গ্রাহক তথ্য সঠিক নয়।" });
      return;
    }
    const result = await dbAdapter.upsertOrder(saved);
    res.status(201).json({ success: true, data: publicOrder(result) });
  } catch (err) {
    console.error("[orders] create failed:", err);
    res.status(400).json({
      success: false,
      error: "অর্ডার সংরক্ষণ করা যায়নি। অনুগ্রহ করে তথ্য যাচাই করে আবার চেষ্টা করুন।",
    });
  }
});

router.post("/payments/sslcommerz/init", async (req, res) => {
  const now = Date.now();
  const ipKey = `sslcommerz-init:${clientIp(req)}`;
  if (isFixedWindowLimited(sslcommerzInitLimits, ipKey, SSLCOMMERZ_INIT_MAX, now)) {
    res.status(429).json({ success: false, error: "অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।" });
    return;
  }
  hitFixedWindow(sslcommerzInitLimits, ipKey, SSLCOMMERZ_INIT_MAX, ORDER_CREATE_WINDOW_MS, now);
  const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  const publicApiUrl = getPublicOrigin("PUBLIC_API_URL");
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!storeId || !storePassword || !publicApiUrl || !publicAppUrl) {
    res.status(503).json({
      success: false,
      error: "SSLCommerz পেমেন্ট বর্তমানে কনফিগার করা নেই।",
    });
    return;
  }

  try {
    const principal = getPrincipal(req);
    const orderId = cleanText(req.body?.orderId, 64);
    const order = await dbAdapter.getOrderById(orderId);
    if (
      !order ||
      (order.userId !== GUEST_ORDER_USER_ID &&
        (principal?.role !== "user" || order.userId !== principal.userId))
    ) {
      res.status(404).json({ success: false, error: "অর্ডার পাওয়া যায়নি।" });
      return;
    }
    if (order.payment !== "sslcommerz" || order.status !== "unpaid") {
      res.status(409).json({ success: false, error: "এই অর্ডারের পেমেন্ট শুরু করা যাচ্ছে না।" });
      return;
    }
    // A previous, unfinished attempt must not block a fresh payment: the new
    // session supersedes the old one (its tran_id simply stops matching).
    if (order.paymentSessionToken) {
      await dbAdapter.upsertOrder({ ...order, paymentSessionToken: undefined });
      order.paymentSessionToken = undefined;
    }
    if (order.total < ONLINE_GATEWAY_MIN_TOTAL || order.total > ONLINE_GATEWAY_MAX_TOTAL) {
      res.status(400).json({
        success: false,
        error: "SSLCommerz-এ ১০ থেকে ৫,০০,০০০ টাকার মধ্যে পেমেন্ট করা যাবে।",
      });
      return;
    }

    const channel = cleanChannelId(req.body?.channel);
    const multiCardName = channel ? SSLCOMMERZ_CHANNEL_MAP[channel] : undefined;
    const sandbox = process.env.SSLCOMMERZ_SANDBOX === "true";
    const gatewayHost = sandbox
      ? "https://sandbox.sslcommerz.com"
      : "https://securepay.sslcommerz.com";
    const tranId = `MC${randomBytes(14).toString("hex").toUpperCase()}`;
    const callbackBase = `${publicApiUrl}/api/payments/sslcommerz`;
    const fields = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePassword,
      total_amount: order.total.toFixed(2),
      currency: "BDT",
      tran_id: tranId,
      success_url: `${callbackBase}/success`,
      fail_url: `${callbackBase}/fail`,
      cancel_url: `${callbackBase}/cancel`,
      ipn_url: `${callbackBase}/ipn`,
      cus_name: order.name,
      cus_email: "customer@medicostbd.com",
      cus_phone: order.phone,
      cus_add1: order.address,
      cus_city: order.district,
      cus_country: "Bangladesh",
      shipping_method: "YES",
      product_name: "MediCostBD order",
      product_category: "Medicine",
      product_profile: "physical-goods",
      ship_name: order.name,
      ship_add1: order.address,
      ship_city: order.district,
      ship_postcode: "0000",
      ship_country: "Bangladesh",
      num_of_item: String(order.items.reduce((sum, item) => sum + item.qty, 0)),
      value_a: order.id,
      ...(multiCardName ? { multi_card_name: multiCardName } : {}),
    });
    const gatewayResponse = await fetch(`${gatewayHost}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fields,
      signal: AbortSignal.timeout(15000),
    });
    if (!gatewayResponse.ok) {
      throw new Error(`SSLCommerz returned HTTP ${gatewayResponse.status}`);
    }
    const gatewayData = (await gatewayResponse.json()) as {
      status?: string;
      GatewayPageURL?: string;
    };
    let gatewayUrl: URL | undefined;
    try {
      gatewayUrl = new URL(gatewayData.GatewayPageURL ?? "");
    } catch {
      gatewayUrl = undefined;
    }
    if (
      gatewayData.status !== "SUCCESS" ||
      !gatewayUrl ||
      gatewayUrl.protocol !== "https:" ||
      gatewayUrl.hostname !== (sandbox ? "sandbox.sslcommerz.com" : "securepay.sslcommerz.com")
    ) {
      throw new Error("SSLCommerz did not return a valid payment URL.");
    }

    await dbAdapter.upsertOrder({ ...order, paymentSessionToken: tranId });
    res.json({ success: true, data: { gatewayUrl: gatewayUrl.toString() } });
  } catch (err) {
    console.error(
      "[Payment] SSLCommerz initiation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    res.status(502).json({
      success: false,
      error: "পেমেন্ট শুরু করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।",
    });
  }
});

router.post("/payments/sslcommerz/success", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }

  const orderId = cleanText(req.body?.value_a, 64);
  const redirectToPayment = () =>
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=failed`);
  try {
    const paidOrder = await validateAndSettleSslCommerzPayment(
      req.body
    );
    if (!paidOrder) {
      redirectToPayment();
      return;
    }
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(paidOrder.id)}?payment=success`);
  } catch (err) {
    console.error(
      "[Payment] SSLCommerz callback validation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    redirectToPayment();
  }
});

router.post("/payments/sslcommerz/ipn", async (req, res) => {
  try {
    const paidOrder = await validateAndSettleSslCommerzPayment(
      req.body
    );
    if (!paidOrder) {
      res.status(400).json({ success: false, error: "Payment notification could not be validated." });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error(
      "[Payment] SSLCommerz IPN validation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    res.status(502).json({ success: false, error: "Payment notification validation failed." });
  }
});

router.post("/payments/sslcommerz/fail", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }
  try {
    const orderId = await clearPendingSslCommerzSession(req.body);
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=failed`);
  } catch (err) {
    console.error("[Payment] Could not clear failed SSLCommerz session.", err);
    res.status(502).send("Payment status could not be updated.");
  }
});

router.post("/payments/sslcommerz/cancel", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }
  try {
    const orderId = await clearPendingSslCommerzSession(req.body);
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=cancelled`);
  } catch (err) {
    console.error("[Payment] Could not clear cancelled SSLCommerz session.", err);
    res.status(502).send("Payment status could not be updated.");
  }
});

// ── Sonali Payment Gateway (SPG) — Sonali Bank PLC ──────────────────────────
//
// https://spg.com.bd is Sonali Bank PLC's payment gateway. SPG does not
// publish a public API manual; merchants receive credentials and the
// integration document from Sonali Bank IT (itd@sonalibank.com.bd) during
// onboarding, and the sandbox advertised on spg.com.bd is
// https://spgapi.sblesheba.com:6314.
//
// The implementation below mirrors the SSLCommerz hosted-checkout pattern:
//   1. server-to-server session init  -> SPG hosted payment page URL
//   2. customer browser redirected to that page
//   3. SPG calls our success/fail/cancel/ipn callbacks
//   4. we verify server-to-server before marking the order paid
// Everything that depends on the SPG manual is isolated in this section and is
// configurable via env vars (see .env.example). After merchant onboarding,
// set the SONALI_* variables and, if the SPG manual uses different field
// names, align `buildSonaliInitFields` and `readSonaliVerifyResult` — the
// rest of the flow (rate limiting, ownership checks, idempotency, amount and
// currency verification, redirect handling) is complete as-is.

interface SonaliConfig {
  baseUrl: URL;
  merchantId: string;
  merchantPassword: string;
  initPath: string;
  verifyPath: string;
  allowedCheckoutHosts: Set<string>;
}

function getSonaliConfig(): SonaliConfig | undefined {
  const rawBase = process.env.SONALI_GATEWAY_BASE_URL?.trim();
  const merchantId = process.env.SONALI_MERCHANT_ID?.trim();
  const merchantPassword = process.env.SONALI_MERCHANT_PASSWORD;
  if (!rawBase || !merchantId || !merchantPassword) return undefined;

  const initPath = process.env.SONALI_INIT_PATH?.trim() || "/api/payment/init";
  const verifyPath = process.env.SONALI_VERIFY_PATH?.trim() || "/api/payment/verify";
  if (
    !initPath.startsWith("/") ||
    !verifyPath.startsWith("/") ||
    initPath.includes("..") ||
    verifyPath.includes("..")
  ) {
    return undefined;
  }
  try {
    const baseUrl = new URL(rawBase);
    if (baseUrl.username || baseUrl.password) return undefined;
    const simulation = sonaliSimulationEnabled();
    if (simulation) {
      // The local SPG simulator runs over plain HTTP on localhost only.
      if (baseUrl.protocol !== "http:" || !isLocalHostname(baseUrl.hostname)) {
        return undefined;
      }
    } else if (process.env.NODE_ENV === "production" && baseUrl.protocol !== "https:") {
      return undefined;
    }
    // Hosts the customer may be redirected to after checkout. Defaults to the
    // configured base host plus the hosts advertised on spg.com.bd.
    const allowedCheckoutHosts = new Set<string>(
      [
        baseUrl.hostname.toLowerCase(),
        ...(process.env.SONALI_CHECKOUT_ALLOWED_HOSTS ?? "")
          .split(",")
          .map((host) => host.trim().toLowerCase())
          .filter(Boolean),
      ]
    );
    return { baseUrl, merchantId, merchantPassword, initPath, verifyPath, allowedCheckoutHosts };
  } catch {
    return undefined;
  }
}

/**
 * Builds the SPG session-init payload (form-encoded). Field names follow the
 * de-facto hosted-checkout convention used by Bangladeshi gateways; align
 * with the SPG integration manual received at onboarding.
 */
function buildSonaliInitFields(
  config: SonaliConfig,
  order: Order,
  tranId: string,
  callbackBase: string,
  channel?: string
): URLSearchParams {
  return new URLSearchParams({
    merchant_id: config.merchantId,
    merchant_password: config.merchantPassword,
    total_amount: order.total.toFixed(2),
    currency: "BDT",
    tran_id: tranId,
    success_url: `${callbackBase}/success`,
    fail_url: `${callbackBase}/fail`,
    cancel_url: `${callbackBase}/cancel`,
    ipn_url: `${callbackBase}/ipn`,
    cus_name: order.name,
    cus_email: "customer@medicostbd.com",
    cus_phone: order.phone,
    cus_add1: order.address,
    cus_city: order.district,
    cus_country: "Bangladesh",
    shipping_method: "YES",
    product_name: "MediCostBD order",
    product_category: "Medicine",
    product_profile: "physical-goods",
    ship_name: order.name,
    ship_add1: order.address,
    ship_city: order.district,
    ship_country: "Bangladesh",
    num_of_item: String(order.items.reduce((sum, item) => sum + item.qty, 0)),
    value_a: order.id,
    ...(channel ? { payment_method: channel, value_b: channel } : {}),
  });
}

/** Reads the hosted-checkout redirect URL from an SPG init response. */
function readSonaliInitRedirect(
  config: SonaliConfig,
  data: Record<string, unknown>
): URL | undefined {
  const status = cleanText(data.status, 20).toUpperCase();
  if (!["SUCCESS", "OK", "INITIATED"].includes(status)) return undefined;
  const candidate = [
    data.GatewayPageURL,
    data.payment_url,
    data.redirect_url,
    data.redirectUrl,
    data.paymentUrl,
    data.url,
  ].find((value) => typeof value === "string" && value.trim().length > 0);
  if (typeof candidate !== "string") return undefined;
  try {
    const url = new URL(candidate);
    const protocolAllowed =
      url.protocol === "https:" ||
      (sonaliSimulationEnabled() &&
        url.protocol === "http:" &&
        isLocalHostname(url.hostname));
    if (
      !protocolAllowed ||
      !config.allowedCheckoutHosts.has(url.hostname.toLowerCase())
    ) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

/**
 * Verifies a payment server-to-server with SPG and marks the order paid.
 * Accepts only responses whose status is a known success token; when the
 * response carries tran_id / amount / currency / value_a they must match the
 * order exactly.
 */
async function validateAndSettleSonaliPayment(
  body: unknown
): Promise<Order | undefined> {
  const config = getSonaliConfig();
  if (!config) {
    throw new Error("Sonali Payment Gateway credentials are not configured.");
  }

  const payload =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const orderId = cleanText(payload.value_a, 64);
  const order = await dbAdapter.getOrderById(orderId);
  if (!order || order.payment !== "sonali") return undefined;
  if (order.status === "paid") return order;

  const tranId = cleanText(payload.tran_id, 120);
  const valId =
    cleanText(payload.val_id, 120) ||
    cleanText(payload.bank_tran_id, 120) ||
    tranId;
  if (!tranId || tranId !== order.paymentSessionToken) return undefined;

  const verifyResponse = await fetch(
    new URL(config.verifyPath, config.baseUrl).toString(),
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        merchant_id: config.merchantId,
        merchant_password: config.merchantPassword,
        tran_id: tranId,
        ...(valId ? { val_id: valId } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!verifyResponse.ok) {
    throw new Error(`SPG verification returned HTTP ${verifyResponse.status}`);
  }
  const verification = (await verifyResponse.json()) as Record<string, unknown>;
  const status = cleanText(verification.status, 20).toUpperCase();
  const SUCCESS_STATUSES = ["VALID", "VALIDATED", "SUCCESS", "PAID", "COMPLETED"];
  if (!SUCCESS_STATUSES.includes(status)) return undefined;

  const verifiedTranId = cleanText(verification.tran_id, 120);
  if (verifiedTranId && verifiedTranId !== order.paymentSessionToken) {
    return undefined;
  }
  const verifiedOrderId = cleanText(verification.value_a, 64);
  if (!verifiedOrderId || verifiedOrderId !== order.id) return undefined;
  const rawAmount =
    verification.amount ?? verification.currency_amount;
  const amountValue =
    typeof rawAmount === "string" || typeof rawAmount === "number"
      ? Number(rawAmount)
      : NaN;
  if (!Number.isFinite(amountValue) || amountValue !== order.total) {
    return undefined;
  }
  const currency = cleanText(
    verification.currency ?? verification.currency_type,
    8
  ).toUpperCase();
  if (!currency || currency !== "BDT") return undefined;

  const senderBank =
    cleanText(verification.payment_method, 80) ||
    cleanText(verification.payment_channel, 80) ||
    cleanText(verification.channel, 80) ||
    cleanText(verification.card_type, 80) ||
    undefined;

  return dbAdapter.upsertOrder({
    ...order,
    status: "paid",
    paidAt: new Date().toISOString(),
    trxId: cleanText(verification.bank_tran_id, 64) || valId || tranId,
    senderBank,
  });
}

async function clearPendingSonaliSession(body: unknown): Promise<string> {
  const payload =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const orderId = cleanText(payload.value_a, 64);
  const tranId = cleanText(payload.tran_id, 120);
  const order = await dbAdapter.getOrderById(orderId);
  if (
    order &&
    order.payment === "sonali" &&
    order.status === "unpaid" &&
    tranId &&
    order.paymentSessionToken === tranId
  ) {
    await dbAdapter.upsertOrder({ ...order, paymentSessionToken: undefined });
  }
  return orderId;
}

router.post("/payments/sonali/init", async (req, res) => {
  const now = Date.now();
  const ipKey = `sonali-init:${clientIp(req)}`;
  if (isFixedWindowLimited(sonaliInitLimits, ipKey, SSLCOMMERZ_INIT_MAX, now)) {
    res.status(429).json({ success: false, error: "অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।" });
    return;
  }
  hitFixedWindow(sonaliInitLimits, ipKey, SSLCOMMERZ_INIT_MAX, ORDER_CREATE_WINDOW_MS, now);
  const config = getSonaliConfig();
  const publicApiUrl = getPublicOrigin("PUBLIC_API_URL");
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!config || !publicApiUrl || !publicAppUrl) {
    res.status(503).json({
      success: false,
      error: "Sonali Payment Gateway পেমেন্ট বর্তমানে কনফিগার করা নেই।",
    });
    return;
  }

  try {
    const principal = getPrincipal(req);
    const orderId = cleanText(req.body?.orderId, 64);
    const order = await dbAdapter.getOrderById(orderId);
    if (
      !order ||
      (order.userId !== GUEST_ORDER_USER_ID &&
        (principal?.role !== "user" || order.userId !== principal.userId))
    ) {
      res.status(404).json({ success: false, error: "অর্ডার পাওয়া যায়নি।" });
      return;
    }
    if (order.payment !== "sonali" || order.status !== "unpaid") {
      res.status(409).json({ success: false, error: "এই অর্ডারের পেমেন্ট শুরু করা যাচ্ছে না।" });
      return;
    }
    // A previous, unfinished attempt must not block a fresh payment: the new
    // session supersedes the old one (its tran_id simply stops matching).
    if (order.paymentSessionToken) {
      await dbAdapter.upsertOrder({ ...order, paymentSessionToken: undefined });
      order.paymentSessionToken = undefined;
    }
    if (
      order.total < ONLINE_GATEWAY_MIN_TOTAL ||
      order.total > ONLINE_GATEWAY_MAX_TOTAL
    ) {
      res.status(400).json({
        success: false,
        error: "গেটওয়েতে ১০ থেকে ৫,০০,০০০ টাকার মধ্যে পেমেন্ট করা যাবে।",
      });
      return;
    }

    const channel = cleanChannelId(req.body?.channel);
    const tranId = `MC${randomBytes(14).toString("hex").toUpperCase()}`;
    const callbackBase = `${publicApiUrl}/api/payments/sonali`;
    const fields = buildSonaliInitFields(config, order, tranId, callbackBase, channel);
    const gatewayResponse = await fetch(
      new URL(config.initPath, config.baseUrl).toString(),
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: fields,
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!gatewayResponse.ok) {
      throw new Error(`Sonali Payment Gateway returned HTTP ${gatewayResponse.status}`);
    }
    const gatewayData = (await gatewayResponse.json()) as Record<string, unknown>;
    const gatewayUrl = readSonaliInitRedirect(config, gatewayData);
    if (!gatewayUrl) {
      throw new Error("Sonali Payment Gateway did not return a valid payment URL.");
    }

    await dbAdapter.upsertOrder({ ...order, paymentSessionToken: tranId });
    res.json({ success: true, data: { gatewayUrl: gatewayUrl.toString() } });
  } catch (err) {
    console.error(
      "[Payment] Sonali Payment Gateway initiation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    res.status(502).json({
      success: false,
      error: "পেমেন্ট শুরু করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।",
    });
  }
});

router.post("/payments/sonali/success", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }

  const orderId = cleanText(req.body?.value_a, 64);
  const redirectToPayment = () =>
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=failed`);
  try {
    const paidOrder = await validateAndSettleSonaliPayment(req.body);
    if (!paidOrder) {
      redirectToPayment();
      return;
    }
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(paidOrder.id)}?payment=success`);
  } catch (err) {
    console.error(
      "[Payment] Sonali Payment Gateway callback validation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    redirectToPayment();
  }
});

router.post("/payments/sonali/ipn", async (req, res) => {
  try {
    const paidOrder = await validateAndSettleSonaliPayment(req.body);
    if (!paidOrder) {
      res.status(400).json({ success: false, error: "Payment notification could not be validated." });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error(
      "[Payment] Sonali Payment Gateway IPN validation failed.",
      err instanceof Error ? err.name : "Unknown error"
    );
    res.status(502).json({ success: false, error: "Payment notification validation failed." });
  }
});

router.post("/payments/sonali/fail", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }
  try {
    const orderId = await clearPendingSonaliSession(req.body);
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=failed`);
  } catch (err) {
    console.error("[Payment] Could not clear failed Sonali Payment Gateway session.", err);
    res.status(502).send("Payment status could not be updated.");
  }
});

router.post("/payments/sonali/cancel", async (req, res) => {
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  if (!publicAppUrl) {
    res.status(503).send("Payment callback is not configured.");
    return;
  }
  try {
    const orderId = await clearPendingSonaliSession(req.body);
    res.redirect(303, `${publicAppUrl}/receipt/${encodeURIComponent(orderId)}?payment=cancelled`);
  } catch (err) {
    console.error("[Payment] Could not clear cancelled Sonali Payment Gateway session.", err);
    res.status(502).send("Payment status could not be updated.");
  }
});

// ── 7. Doctor Appointments ────────────────────────────────────────────────

router.get("/appointments", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const list = await dbAdapter.getAppointments(principal.userId);
    res.json({ success: true, data: list });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "সিরিয়াল বুকিং লোড করা যায়নি।",
    });
  }
});

router.post("/appointments", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const input = req.body as Appointment;
    const doctor = (await dbAdapter.getDoctors()).find((entry) => entry.id === Number(input.doctorId));
    const patientName = cleanText(input.patientName, 80);
    const patientPhone = cleanText(input.patientPhone, 20)
      .replace(/[\s\-+]/g, "")
      .replace(/^88/, "");
    const preferredDate = cleanText(input.preferredDate, 10);
    const today = new Date().toISOString().slice(0, 10);
    if (
      !doctor ||
      patientName.length < 2 ||
      !BD_PHONE_PATTERN.test(patientPhone) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) ||
      preferredDate < today ||
      Number.isNaN(Date.parse(`${preferredDate}T00:00:00.000Z`))
    ) {
      res.status(400).json({ success: false, error: "বৈধ ডাক্তার ও বুকিং তথ্য আবশ্যক।" });
      return;
    }
    const saved = await dbAdapter.upsertAppointment({
      id: randomUUID(),
      userId: principal.userId,
      doctorId: doctor.id,
      doctorName: doctor.name,
      doctorDept: doctor.dept,
      hospitalName: doctor.hosp,
      district: doctor.dist,
      visitTime: doctor.time,
      fee: doctor.fee,
      patientName,
      patientPhone,
      patientAge: cleanText(input.patientAge, 3) || undefined,
      symptomsNote: cleanText(input.symptomsNote, 200) || undefined,
      preferredDate,
      serialToken: `SL-${doctor.id}-${randomBytes(3).toString("hex").toUpperCase()}`,
      status: "confirmed",
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "সিরিয়াল বুকিং সংরক্ষণ করা যায়নি।",
    });
  }
});

router.patch("/appointments/:id/cancel", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const all = await dbAdapter.getAppointments(principal.userId);
    const target = all.find((a) => a.id === req.params.id);
    if (!target) {
      res.status(404).json({ success: false, error: "বুকিং পাওয়া যায়নি।" });
      return;
    }
    const updated = await dbAdapter.upsertAppointment({
      ...target,
      status: "cancelled",
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "বুকিং বাতিল করা যায়নি।",
    });
  }
});

// ── 8. Monthly Medicine Bundles ───────────────────────────────────────────

router.get("/bundles", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const list = await dbAdapter.getBundles(principal.userId);
    res.json({ success: true, data: list });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "বান্ডিল লোড করা যায়নি।",
    });
  }
});

router.post("/bundles", async (req, res) => {
  try {
    const principal = getPrincipal(req);
    if (principal?.role === "admin") {
      res.status(403).json({ success: false, error: "অনুমতি নেই।" });
      return;
    }
    const input = req.body as {
      name?: unknown;
      items?: unknown;
      reminderDay?: unknown;
      phone?: unknown;
    };
    const name = cleanText(input?.name, 60);
    if (!name || !Array.isArray(input?.items) || input.items.length === 0 || input.items.length > 50) {
      res.status(400).json({ success: false, error: "বান্ডিলের নাম ও ওষুধের তালিকা দিন।" });
      return;
    }
    if (
      input.reminderDay !== undefined &&
      input.reminderDay !== null &&
      (!Number.isInteger(input.reminderDay) ||
        Number(input.reminderDay) < 1 ||
        Number(input.reminderDay) > 31)
    ) {
      res.status(400).json({ success: false, error: "১–৩১ তারিখের মধ্যে দিন বেছে নিন।" });
      return;
    }
    const reminderDay =
      input.reminderDay === undefined || input.reminderDay === null
        ? undefined
        : Number(input.reminderDay);
    const phone = cleanText(input.phone, 20)
      .replace(/[\s\-+]/g, "")
      .replace(/^88/, "");
    const validPhone = BD_PHONE_PATTERN.test(phone) ? phone : undefined;
    if (reminderDay !== undefined && !validPhone) {
      res.status(400).json({
        success: false,
        error: "SMS পেতে অর্ডারের সঠিক মোবাইল নম্বর দিন।",
      });
      return;
    }

    const now = Date.now();
    const ipKey = `bundle-create:${clientIp(req)}`;
    if (
      isFixedWindowLimited(
        bundleCreateLimits,
        ipKey,
        BUNDLE_CREATE_MAX_PER_IP,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "অনেকবার চেষ্টা করা হয়েছে। পরে আবার চেষ্টা করুন।",
      });
      return;
    }
    if (
      reminderDay !== undefined &&
      validPhone &&
      isFixedWindowLimited(
        bundleReminderPhoneLimits,
        validPhone,
        BUNDLE_REMINDER_MAX_PER_PHONE,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "এই নম্বরে রিমাইন্ডার সীমা পূর্ণ। আগামীকাল চেষ্টা করুন।",
      });
      return;
    }

    if (
      !hitFixedWindow(
        bundleCreateLimits,
        ipKey,
        BUNDLE_CREATE_MAX_PER_IP,
        BUNDLE_CREATE_WINDOW_MS,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "অনেকবার চেষ্টা করা হয়েছে। পরে আবার চেষ্টা করুন।",
      });
      return;
    }
    if (
      reminderDay !== undefined &&
      validPhone &&
      !hitFixedWindow(
        bundleReminderPhoneLimits,
        validPhone,
        BUNDLE_REMINDER_MAX_PER_PHONE,
        BUNDLE_REMINDER_PHONE_WINDOW_MS,
        now
      )
    ) {
      res.status(429).json({
        success: false,
        error: "এই নম্বরে রিমাইন্ডার সীমা পূর্ণ। আগামীকাল চেষ্টা করুন।",
      });
      return;
    }

    const medicines = await dbAdapter.getMedicines();
    const medicinesById = new Map<number, Medicine>();
    for (const medicine of medicines) {
      if (!medicinesById.has(medicine.id)) medicinesById.set(medicine.id, medicine);
    }
    const items = input.items.map((item) => {
      if (!item || typeof item !== "object") return null;
      const { id, qty } = item as Record<string, unknown>;
      const medicine = medicinesById.get(Number(id));
      const quantity = Number(qty);
      if (!medicine || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return null;
      }
      return { id: medicine.id, qty: quantity };
    });
    if (items.some((item) => !item)) {
      res.status(400).json({ success: false, error: "বান্ডিলে ভুল ওষুধ বা পরিমাণ আছে।" });
      return;
    }

    const saved: Bundle = await dbAdapter.upsertBundle({
      id: randomUUID(),
      userId: principal?.role === "user" ? principal.userId : GUEST_ORDER_USER_ID,
      phone: validPhone,
      name,
      items: items as NonNullable<Bundle["items"]>,
      createdAt: new Date().toISOString(),
      reminderDay,
    });
    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "বান্ডিল সেভ করা যায়নি।",
    });
  }
});

router.patch("/bundles/:id/reminder", async (req, res) => {
  try {
    const principal = getPrincipal(req);
    if (principal?.role === "admin") {
      res.status(403).json({ success: false, error: "অনুমতি নেই।" });
      return;
    }
    const ownerId =
      principal?.role === "user" ? principal.userId : GUEST_ORDER_USER_ID;
    let existing = (await dbAdapter.getBundles(ownerId)).find(
      (bundle) => bundle.id === req.params.id
    );
    if (!existing && principal?.role === "user") {
      existing = (await dbAdapter.getBundles(GUEST_ORDER_USER_ID)).find(
        (bundle) => bundle.id === req.params.id
      );
    }
    if (!existing) {
      res.status(404).json({ success: false, error: "বান্ডিল পাওয়া যায়নি।" });
      return;
    }

    const reminderDay = req.body?.reminderDay;
    if (
      reminderDay !== null &&
      (!Number.isInteger(reminderDay) ||
        Number(reminderDay) < 1 ||
        Number(reminderDay) > 31)
    ) {
      res.status(400).json({
        success: false,
        error: "১–৩১ তারিখ বেছে নিন, অথবা রিমাইন্ডার বন্ধ করুন।",
      });
      return;
    }

    const updatedReminderDay =
      reminderDay === null ? undefined : Number(reminderDay);
    let phone = existing.phone;
    if (!phone && existing.userId !== GUEST_ORDER_USER_ID) {
      phone = (await dbAdapter.getUserById(existing.userId))?.phone;
    }
    if (updatedReminderDay !== undefined && (!phone || !BD_PHONE_PATTERN.test(phone))) {
      res.status(400).json({
        success: false,
        error: "SMS পেতে অর্ডারের সঠিক মোবাইল নম্বর দিন।",
      });
      return;
    }
    const updated = await dbAdapter.upsertBundle({
      ...existing,
      phone,
      reminderDay: updatedReminderDay,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "রিমাইন্ডার আপডেট করা যায়নি।",
    });
  }
});

router.patch("/bundles/:id/ordered", async (req, res) => {
  try {
    const principal = getPrincipal(req);
    if (principal?.role === "admin") {
      res.status(403).json({ success: false, error: "অনুমতি নেই।" });
      return;
    }
    const ownerId =
      principal?.role === "user" ? principal.userId : GUEST_ORDER_USER_ID;
    let existing = (await dbAdapter.getBundles(ownerId)).find(
      (bundle) => bundle.id === req.params.id
    );
    if (!existing && principal?.role === "user") {
      existing = (await dbAdapter.getBundles(GUEST_ORDER_USER_ID)).find(
        (bundle) => bundle.id === req.params.id
      );
    }
    if (!existing) {
      res.status(404).json({ success: false, error: "বান্ডিল পাওয়া যায়নি।" });
      return;
    }
    const orderId = cleanText(req.body?.orderId, 64);
    const order = orderId ? await dbAdapter.getOrderById(orderId) : undefined;
    const orderOwnerId =
      principal?.role === "user" ? principal.userId : GUEST_ORDER_USER_ID;
    if (!order || order.userId !== orderOwnerId || !BD_PHONE_PATTERN.test(order.phone)) {
      res.status(400).json({
        success: false,
        error: "বান্ডিলটি অর্ডারের সঙ্গে মেলানো যায়নি।",
      });
      return;
    }
    const updated = await dbAdapter.upsertBundle({
      ...existing,
      phone: order.phone,
      lastOrderedAt: order.date,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "বান্ডিল আপডেট করা যায়নি।",
    });
  }
});

router.delete("/bundles/:id", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const ownedBundle = (await dbAdapter.getBundles(principal.userId)).some(
      (bundle) => bundle.id === req.params.id
    );
    if (!ownedBundle) {
      res.status(404).json({ success: false, error: "বান্ডিল পাওয়া যায়নি।" });
      return;
    }
    await dbAdapter.deleteBundle(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: "বান্ডিল মোছা যায়নি।",
    });
  }
});

// ── 9. Prescription Verification (Rx) ─────────────────────────────────────

router.get("/rx-verifications", requireUser, async (req, res) => {
  try {
    const principal = (req as AuthenticatedRequest).principal as Extract<Principal, { role: "user" }>;
    const list = await dbAdapter.getRxVerifications(principal.userId);
    res.json({ success: true, data: list });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "প্রেসক্রিপশন ভেরিফিকেশন তালিকা লোড করা যায়নি।",
    });
  }
});

router.post("/rx-verifications", requireUser, (_req, res) => {
  res.status(503).json({
    success: false,
    error: "লাইসেন্সধারী পেশাজীবীর যাচাই-সেবা চালু না হওয়া পর্যন্ত প্রেসক্রিপশন গ্রহণ করা হচ্ছে না।",
  });
});

// ── 10. Medical Vault Documents ───────────────────────────────────────────
// Medical reports/prescriptions are stored in the configured database
// (MySQL MEDIUMBLOB / MongoDB binary / dev JSON file), tied to the user.

const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const DOCUMENT_MAX_BASE64 = Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4 + 8;

function parseDocumentBody(
  body: unknown,
  userId: string
): { doc: MedicalDocument; data: Buffer } | { error: string } {
  if (!body || typeof body !== "object") {
    return { error: "সঠিক ডকুমেন্ট তথ্য দিন।" };
  }
  const record = body as Record<string, unknown>;
  const kind =
    record.kind === "prescription" || record.kind === "report"
      ? record.kind
      : null;
  const title = cleanText(record.title, 100);
  const rawDate = cleanText(record.date, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);
  const doctor = cleanText(record.doctor, 80) || undefined;
  const note = cleanText(record.note, 250) || undefined;
  const fileName = cleanText(record.fileName, 100) || "document";
  const mime = typeof record.mime === "string" ? record.mime : "";

  if (!kind) {
    return { error: "ডকুমেন্টের ধরন (রিপোর্ট বা প্রেসক্রিপশন) নির্বাচন করুন।" };
  }
  if (!title || title.length < 2) {
    return { error: "ডকুমেন্টের একটি শিরোনাম লিখুন।" };
  }
  if (!ALLOWED_DOCUMENT_MIMES.has(mime)) {
    return { error: "শুধুমাত্র JPG, PNG, WebP বা PDF ফাইল আপলোড করা যাবে।" };
  }
  const dataBase64 =
    typeof record.dataBase64 === "string" ? record.dataBase64 : "";
  if (
    !dataBase64 ||
    dataBase64.length > DOCUMENT_MAX_BASE64 ||
    !/^[A-Za-z0-9+/=\r\n]+$/.test(dataBase64)
  ) {
    return { error: "ফাইলটি সর্বোচ্চ 5 MB হতে পারবে।" };
  }
  const data = Buffer.from(dataBase64, "base64");
  if (data.length === 0) {
    return { error: "খালি ফাইল আপলোড করা যাবে না।" };
  }
  if (data.length > DOCUMENT_MAX_BYTES) {
    return { error: "ফাইলটি সর্বোচ্চ 5 MB হতে পারবে।" };
  }
  if (!verifyFileSignature(new Uint8Array(data), mime)) {
    return {
      error: "ফাইলটির ফরম্যাট সঠিক নয় বা পরিবর্তন করা হয়েছে। আসল JPG, PNG, WebP বা PDF ফাইল দিন।",
    };
  }

  return {
    doc: {
      id: randomUUID(),
      userId,
      kind,
      title,
      date,
      doctor,
      note,
      fileName,
      mime,
      size: data.length,
      createdAt: new Date().toISOString(),
    },
    data,
  };
}

router.get("/documents", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<
      Principal,
      { role: "user" }
    >;
    res.json({ success: true, data: await dbAdapter.listDocuments(userId) });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডকুমেন্ট তালিকা লোড করা যায়নি।",
    });
  }
});

router.post("/documents", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<
      Principal,
      { role: "user" }
    >;
    const parsed = parseDocumentBody(req.body, userId);
    if ("error" in parsed) {
      res.status(400).json({ success: false, error: parsed.error });
      return;
    }
    const saved = await dbAdapter.addDocument(parsed.doc, parsed.data);
    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডকুমেন্ট সংরক্ষণ করা যায়নি।",
    });
  }
});

router.get("/documents/:id/file", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<
      Principal,
      { role: "user" }
    >;
    const id = cleanText(req.params.id, 64);
    const found = await dbAdapter.getDocumentFile(userId, id);
    if (!found) {
      res.status(404).json({ success: false, error: "ডকুমেন্ট পাওয়া যায়নি।" });
      return;
    }
    const fallbackName = `document${
      { "application/pdf": ".pdf", "image/png": ".png", "image/webp": ".webp" }[
        found.mime
      ] ?? ".jpg"
    }`;
    const asciiName = found.fileName.replace(/[^\x20-\x7e]/g, "_").slice(0, 100) ||
      fallbackName;
    res.setHeader("Content-Type", found.mime);
    res.setHeader("Content-Length", String(found.data.length));
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(
        found.fileName
      )}`
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(found.data);
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডকুমেন্ট লোড করা যায়নি।",
    });
  }
});

router.delete("/documents/:id", requireUser, async (req, res) => {
  try {
    const { userId } = (req as AuthenticatedRequest).principal as Extract<
      Principal,
      { role: "user" }
    >;
    const id = cleanText(req.params.id, 64);
    const removed = await dbAdapter.deleteDocument(userId, id);
    if (!removed) {
      res.status(404).json({ success: false, error: "ডকুমেন্ট পাওয়া যায়নি।" });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: "ডকুমেন্ট মুছে ফেলা যায়নি।",
    });
  }
});

// ── Health Check ──────────────────────────────────────────────────────────

router.get("/health", (_req, res) => {
  res.json({
    success: true,
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

// ── 11. AI Endpoints (DeepSeek/OpenAI-compatible) ─────────────────────────
// AI calls cost money per request, so throttle per-IP even for anonymous callers.
function aiRateLimit(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  if (
    !hitFixedWindow(
      aiRequestLimits,
      `ai:${clientIp(req)}`,
      AI_REQUEST_MAX,
      AI_REQUEST_WINDOW_MS,
      now
    )
  ) {
    res.status(429).json({
      success: false,
      error: "AI অনুরোধের সীমা অতিক্রম করেছে। এক ঘণ্টা পরে আবার চেষ্টা করুন।",
    });
    return;
  }
  next();
}

router.get("/ai/status", (_req, res) => {
  const aiConfig = getAiConfig();
  res.json({
    success: true,
    configured: isAiConfigured(),
    provider: aiConfig.baseUrl.includes("deepseek")
      ? "deepseek"
      : "openai-compatible",
    model: aiConfig.model,
  });
});

router.post("/ai/analyze-symptom", aiRateLimit, async (req, res) => {
  try {
    const { symptom } = req.body as { symptom: string };
    if (!symptom?.trim()) {
      res.status(400).json({ success: false, error: "লক্ষণ লিখুন।" });
      return;
    }
    const result = await analyzeSymptom(symptom.trim());
    res.json({ success: true, data: result });
  } catch (err) {
    res
      .status(500)
      .json({ success: false, error: "AI বিশ্লেষণ ব্যর্থ।" });
  }
});

router.post("/ai/medicine-info", aiRateLimit, async (req, res) => {
  try {
    const { name, generic } = req.body as { name: string; generic: string };
    if (!name?.trim()) {
      res.status(400).json({ success: false, error: "ওষুধের নাম দিন।" });
      return;
    }
    const result = await getMedicineInfo(name.trim(), generic?.trim() || "");
    res.json({ success: true, data: result });
  } catch (err) {
    res
      .status(500)
      .json({ success: false, error: "তথ্য লোড ব্যর্থ।" });
  }
});

router.post("/ai/chat", aiRateLimit, async (req, res) => {
  try {
    const { message, history } = req.body as {
      message: string;
      history?: Array<{ role: "user" | "assistant"; content: string }>;
    };
    if (!message?.trim()) {
      res.status(400).json({ success: false, error: "বার্তা লিখুন।" });
      return;
    }
    const reply = await healthChat(message.trim(), history || []);
    res.json({ success: true, data: { reply } });
  } catch (err) {
    res
      .status(500)
      .json({ success: false, error: "AI চ্যাট ব্যর্থ।" });
  }
});

router.post("/ai/hospital-advice", aiRateLimit, async (req, res) => {
  try {
    const { symptoms, district, budget } = req.body as {
      symptoms: string;
      district: string;
      budget?: string;
    };
    if (!symptoms?.trim()) {
      res.status(400).json({ success: false, error: "লক্ষণ লিখুন।" });
      return;
    }
    const result = await recommendHospitalTier(
      symptoms.trim(),
      district?.trim() || "ঢাকা",
      budget
    );
    res.json({ success: true, data: result });
  } catch (err) {
    res
      .status(500)
      .json({ success: false, error: "পরামর্শ লোড ব্যর্থ।" });
  }
});

// ── 12. Admin Endpoints (RBAC-Controlled) ─────────────────────────────────
function requireAdmin(permission: AdminPermission = "dashboard:read") {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = getAdminSessionToken(req);
    const session = token ? verifySignedSession(token, "admin") : undefined;
    const account = session ? getAdminAccount(session.subject) : undefined;
    if (!account) {
      res.status(401).json({ success: false, error: "Admin access denied." });
      return;
    }
    const permissions = getAdminPermissions(account.role);
    if (!permissions.includes(permission)) {
      res.status(403).json({ success: false, error: "এই কাজের অনুমতি আপনার নেই।" });
      return;
    }
    (req as AuthenticatedRequest).principal = {
      role: "admin",
      email: account.email,
      adminRole: account.role,
      permissions,
    };
    next();
  };
}

function getAdminPrincipal(req: Request): Extract<Principal, { role: "admin" }> {
  return (req as AuthenticatedRequest).principal as Extract<Principal, { role: "admin" }>;
}

function localDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

router.post("/admin/login", async (req, res) => {
  const now = Date.now();
  const ipKey = `admin-login:${clientIp(req)}`;
  if (isFixedWindowLimited(loginFailureLimits, ipKey, LOGIN_FAILURE_MAX, now)) {
    res.status(429).json({ success: false, error: "Too many failed attempts. Try again later." });
    return;
  }
  const { email, password } = req.body as { email?: unknown; password?: unknown };
  if (typeof email !== "string" || typeof password !== "string") {
    res.status(400).json({ success: false, error: "Email and password are required." });
    return;
  }
  if (
    !process.env.ADMIN_USERS?.trim() &&
    (!process.env.ADMIN_EMAIL?.trim() ||
      !(process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD))
  ) {
    res.status(503).json({ success: false, error: "Admin login is not configured on the backend." });
    return;
  }
  const account = await authenticateAdmin(email, password);
  if (!account) {
    hitFixedWindow(
      loginFailureLimits,
      ipKey,
      LOGIN_FAILURE_MAX,
      LOGIN_FAILURE_WINDOW_MS,
      now
    );
    res.status(401).json({ success: false, error: "ভুল admin email অথবা password।" });
    return;
  }
  loginFailureLimits.delete(ipKey);

  const issued = issueSignedSession("admin", account.email, ADMIN_SESSION_TTL_MS);
  setAdminSessionCookie(res, issued.token, issued.expiresAt);
  res.json({
    success: true,
    expiresIn: ADMIN_SESSION_TTL_MS,
    data: {
      email: account.email,
      ...buildAdminCapabilities(account.role),
    },
  });
});

router.post("/admin/logout", requireAdmin(), (_req, res) => {
  clearAdminSessionCookie(res);
  res.json({ success: true });
});

router.get("/admin/me", requireAdmin(), (req, res) => {
  const principal = getAdminPrincipal(req);
  res.json({
    success: true,
    data: {
      email: principal.email,
      ...buildAdminCapabilities(principal.adminRole),
    },
  });
});

// Admin stats overview — strictly scoped to the role's permitted datasets
router.get("/admin/stats", requireAdmin("dashboard:read"), async (req, res) => {
  try {
    const principal = getAdminPrincipal(req);
    const canCatalog = principal.permissions.includes("catalog:read");
    const canOrders =
      principal.permissions.includes("orders:read") ||
      principal.permissions.includes("payments:read");

    const cards: { key: string; label: string; value: string | number }[] = [];
    if (canCatalog) {
      const [hospitals, doctors, medicines, zones] = await Promise.all([
        dbAdapter.getHospitals(),
        dbAdapter.getDoctors(),
        dbAdapter.getMedicines(),
        dbAdapter.getDeliveryZones(),
      ]);
      cards.push(
        { key: "hospitals", label: "হাসপাতাল", value: hospitals.length },
        { key: "doctors", label: "ডাক্তার", value: doctors.length },
        { key: "medicines", label: "ওষুধ ও জেনেরিক আইটেম", value: medicines.length },
        { key: "deliveryZones", label: "ডেলিভারি এলাকা", value: zones.length }
      );
    }
    if (canOrders) {
      const orders = await dbAdapter.getOrders();
      cards.push({ key: "orders", label: "অর্ডার", value: orders.length });
    }
    if (principal.adminRole === "owner") {
      cards.push({ key: "db", label: "Database", value: dbAdapter.getStatus().driver });
    }

    res.json({ success: true, data: { cards } });
  } catch (err) {
    res.status(500).json({ success: false, error: "Stats failed." });
  }
});

// ── Admin: Hospitals ──────────────────────────────────────────────────────

router.get("/admin/hospitals", requireAdmin("catalog:read"), async (_req, res) => {
  try {
    res.json({ success: true, data: await dbAdapter.getHospitals() });
  } catch {
    res.status(500).json({ success: false, error: "হাসপাতালের তথ্য লোড করা যায়নি।" });
  }
});

router.post("/admin/hospitals", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body) || "id" in body) {
      res.status(400).json({ success: false, error: "হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const normalized = parseAdminFormInput(body, "hospitals");
    if (!hasValidHospitalRecord(normalized, false)) {
      res.status(400).json({ success: false, error: "হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const saved = await dbAdapter.createHospital(normalized as Omit<Hospital, "id">);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "হাসপাতাল সংরক্ষণ করা যায়নি।",
    });
  }
});

router.post("/admin/hospitals/bulk", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const { items } = req.body as { items: unknown[] };
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      res.status(400).json({ success: false, error: "প্রতিটি হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const normalized = items.map((item) =>
      normalizeHospitalRecord((item ?? {}) as Record<string, unknown>)
    );
    if (!normalized.every((item) => hasValidHospitalRecord(item, false))) {
      res.status(400).json({ success: false, error: "প্রতিটি হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const results = await Promise.all(
      normalized.map((hospital) =>
        hospital.id !== undefined
          ? dbAdapter.upsertHospital(hospital as Hospital)
          : dbAdapter.createHospital(hospital)
      )
    );
    res.json({ success: true, data: results, count: results.length });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Bulk import failed.",
    });
  }
});

router.put("/admin/hospitals/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: "সঠিক হাসপাতাল ID দিন।" });
      return;
    }
    const normalized = parseAdminFormInput(
      (req.body ?? {}) as Record<string, unknown>,
      "hospitals"
    );
    const merged = { ...normalized, id };
    if (!hasValidHospitalRecord(merged, true)) {
      res.status(400).json({ success: false, error: "হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const existing = (await dbAdapter.getHospitals()).some((h) => h.id === id);
    if (!existing) {
      res.status(404).json({ success: false, error: "হাসপাতালটি পাওয়া যায়নি।" });
      return;
    }
    const saved = await dbAdapter.upsertHospital(merged);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Update failed.",
    });
  }
});

router.delete("/admin/hospitals/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    await dbAdapter.deleteHospital(req.params.id);
    res.json({ success: true, message: "হাসপাতাল মুছে ফেলা হয়েছে।" });
  } catch {
    res.status(500).json({ success: false, error: "Delete failed." });
  }
});

// ── Admin: Doctors ────────────────────────────────────────────────────────

router.get("/admin/doctors", requireAdmin("catalog:read"), async (_req, res) => {
  try {
    res.json({ success: true, data: await dbAdapter.getDoctors() });
  } catch {
    res.status(500).json({ success: false, error: "ডাক্তারদের তালিকা লোড করা যায়নি।" });
  }
});

router.post("/admin/doctors", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body) || "id" in body) {
      res.status(400).json({ success: false, error: "ডাক্তারের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const parsed = parseAdminFormInput(body, "doctors");
    if (!hasValidDoctorRecord(parsed, false)) {
      res.status(400).json({ success: false, error: "ডাক্তারের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const doctor = sanitizeDoctorSerialPhones(parsed as Omit<Doctor, "id">);
    const saved = await dbAdapter.createDoctor(doctor);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Failed.",
    });
  }
});

router.post("/admin/doctors/bulk", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const { items } = req.body as { items: unknown[] };
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 500 ||
      !items.every((item) => hasValidDoctorRecord(item, false))
    ) {
      res.status(400).json({ success: false, error: "প্রতিটি ডাক্তারের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const results = await Promise.all(
      items.map((item) => {
        const doctor = item as Doctor | Omit<Doctor, "id">;
        if ("id" in doctor) {
          return dbAdapter.upsertDoctor(sanitizeDoctorSerialPhones(doctor as Doctor));
        }
        return dbAdapter.createDoctor(sanitizeDoctorSerialPhones(doctor as Omit<Doctor, "id">));
      })
    );
    res.json({ success: true, data: results, count: results.length });
  } catch {
    res.status(500).json({ success: false, error: "Bulk import failed." });
  }
});

router.put("/admin/doctors/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: "সঠিক ডাক্তার ID দিন।" });
      return;
    }
    const parsed = parseAdminFormInput(
      (req.body ?? {}) as Record<string, unknown>,
      "doctors"
    );
    const merged = { ...parsed, id };
    if (!hasValidDoctorRecord(merged, true)) {
      res.status(400).json({ success: false, error: "ডাক্তারের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const doctorExists = (await dbAdapter.getDoctors()).some((d) => d.id === id);
    if (!doctorExists) {
      res.status(404).json({ success: false, error: "ডাক্তারটি পাওয়া যায়নি।" });
      return;
    }
    const doctor = sanitizeDoctorSerialPhones(merged as Doctor);
    const saved = await dbAdapter.upsertDoctor(doctor);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Update failed.",
    });
  }
});

router.delete("/admin/doctors/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    await dbAdapter.deleteDoctor(req.params.id);
    res.json({ success: true, message: "ডাক্তার মুছে ফেলা হয়েছে।" });
  } catch {
    res.status(500).json({ success: false, error: "Delete failed." });
  }
});

// ── Admin: Medicines & Generic Medical Items ──────────────────────────────

router.get("/admin/medicines", requireAdmin("catalog:read"), async (_req, res) => {
  try {
    res.json({ success: true, data: await dbAdapter.getMedicines() });
  } catch {
    res.status(500).json({ success: false, error: "ওষুধের তালিকা লোড করা যায়নি।" });
  }
});

router.post("/admin/medicines", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body) || "id" in body) {
      res.status(400).json({ success: false, error: "ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const category: AdminCatalogCategory =
      body.entryType === "genericItems" ? "genericItems" : "medicines";
    const normalized = parseAdminFormInput(body, category);
    if (!hasValidMedicineRecord(normalized, false)) {
      res.status(400).json({ success: false, error: "ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const saved = await dbAdapter.createMedicine(normalized as Omit<Medicine, "id">);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Failed.",
    });
  }
});

router.post("/admin/medicines/bulk", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const { items } = req.body as { items: unknown[] };
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      res.status(400).json({ success: false, error: "প্রতিটি ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const normalized = items.map((item) =>
      normalizeMedicineRecord((item ?? {}) as Record<string, unknown>)
    );
    if (!normalized.every((item) => hasValidMedicineRecord(item, false))) {
      res.status(400).json({ success: false, error: "প্রতিটি ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const results = await Promise.all(
      normalized.map((medicine) =>
        medicine.id !== undefined
          ? dbAdapter.upsertMedicine(medicine as Medicine)
          : dbAdapter.createMedicine(medicine)
      )
    );
    res.json({ success: true, data: results, count: results.length });
  } catch {
    res.status(500).json({ success: false, error: "Bulk import failed." });
  }
});

router.put("/admin/medicines/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: "সঠিক ওষুধ ID দিন।" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const category: AdminCatalogCategory =
      body.entryType === "genericItems" ? "genericItems" : "medicines";
    const normalized = parseAdminFormInput(body, category);
    const merged = { ...normalized, id };
    if (!hasValidMedicineRecord(merged, true)) {
      res.status(400).json({ success: false, error: "ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
      return;
    }
    const medicineExists = (await dbAdapter.getMedicines()).some((m) => m.id === id);
    if (!medicineExists) {
      res.status(404).json({ success: false, error: "ওষুধটি পাওয়া যায়নি।" });
      return;
    }
    const saved = await dbAdapter.upsertMedicine(merged as Medicine);
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "Update failed.",
    });
  }
});

router.delete("/admin/medicines/:id", requireAdmin("catalog:write"), async (req, res) => {
  try {
    await dbAdapter.deleteMedicine(req.params.id);
    res.json({ success: true, message: "ওষুধ মুছে ফেলা হয়েছে।" });
  } catch {
    res.status(500).json({ success: false, error: "Delete failed." });
  }
});

// ── Admin: CSV Import (parsed & validated on backend) ─────────────────────

router.post("/admin/import-csv/:category", requireAdmin("catalog:write"), async (req, res) => {
  const category = req.params.category as AdminCatalogCategory;
  if (!["hospitals", "doctors", "medicines", "genericItems", "deliveryZones"].includes(category)) {
    res.status(404).json({ success: false, error: "অজানা import category।" });
    return;
  }
  const csv = typeof (req.body as { csv?: unknown })?.csv === "string"
    ? (req.body as { csv: string }).csv
    : "";
  if (!csv.trim()) {
    res.status(400).json({ success: false, error: "CSV ডেটা দিন।" });
    return;
  }

  try {
    const items = parseAdminCsvImport(csv, category);
    if (category === "hospitals") {
      if (!items.every((item) => hasValidHospitalRecord(item, false))) {
        res.status(400).json({ success: false, error: "প্রতিটি হাসপাতালের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
        return;
      }
      const saved = await Promise.all(
        items.map((item) =>
          "id" in item
            ? dbAdapter.upsertHospital(item as unknown as Hospital)
            : dbAdapter.createHospital(item as unknown as Omit<Hospital, "id">)
        )
      );
      res.json({ success: true, count: saved.length, data: saved });
      return;
    }
    if (category === "doctors") {
      if (!items.every((item) => hasValidDoctorRecord(item, false))) {
        res.status(400).json({ success: false, error: "প্রতিটি ডাক্তারের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
        return;
      }
      const saved = await Promise.all(
        items.map((item) =>
          "id" in item
            ? dbAdapter.upsertDoctor(sanitizeDoctorSerialPhones(item as unknown as Doctor))
            : dbAdapter.createDoctor(sanitizeDoctorSerialPhones(item as unknown as Omit<Doctor, "id">))
        )
      );
      res.json({ success: true, count: saved.length, data: saved });
      return;
    }
    if (category === "medicines" || category === "genericItems") {
      if (!items.every((item) => hasValidMedicineRecord(item, false))) {
        res.status(400).json({ success: false, error: "প্রতিটি ওষুধের সব তথ্য পূরণ করে আবার চেষ্টা করুন।" });
        return;
      }
      const saved = await Promise.all(
        items.map((item) =>
          "id" in item
            ? dbAdapter.upsertMedicine(item as unknown as Medicine)
            : dbAdapter.createMedicine(item as unknown as Omit<Medicine, "id">)
        )
      );
      res.json({ success: true, count: saved.length, data: saved });
      return;
    }

    if (!items.every(hasValidDeliveryZone)) {
      res.status(400).json({ success: false, error: "প্রতিটি জেলার নাম ও সঠিক ডেলিভারি চার্জ দিন।" });
      return;
    }
    const saved = await Promise.all(
      items.map((zone) => dbAdapter.upsertDeliveryZone(zone as { district: string; fee: number }))
    );
    res.json({ success: true, count: saved.length, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "CSV import failed.",
    });
  }
});

// ── Admin: Orders & Payments (summaries computed on backend) ──────────────

router.get("/admin/orders", requireAdmin("orders:read"), async (req, res) => {
  try {
    const period = String(req.query.period ?? "all");
    const day = String(req.query.day ?? localDateKey(new Date()));
    const month = String(req.query.month ?? localDateKey(new Date()).slice(0, 7));
    const tab = String(req.query.tab ?? "all");

    const allOrders = await dbAdapter.getOrders();
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
    const now = new Date();
    const summary = {
      orders: 0,
      total: 0,
      subtotal: 0,
      delivery: 0,
      delivered: 0,
      deliveredAmount: 0,
      pending: 0,
      pendingAmount: 0,
      paidAmount: 0,
    };
    const items: Order[] = [];

    for (const rawOrder of allOrders) {
      let inPeriod = true;
      if (period !== "all") {
        const date = new Date(rawOrder.date);
        if (Number.isNaN(date.getTime())) {
          inPeriod = false;
        } else if (period === "day") {
          inPeriod = localDateKey(date) === day;
        } else if (period === "month") {
          inPeriod = localDateKey(date).slice(0, 7) === month;
        } else if (period === "last3months") {
          inPeriod = date >= threeMonthsAgo && date <= now;
        }
      }
      if (!inPeriod) continue;

      const order = publicOrder(rawOrder)!;
      const delivered = order.deliveryStatus === "complete";
      summary.orders += 1;
      summary.total += order.total;
      summary.subtotal += order.subtotal;
      summary.delivery += order.delivery;
      if (delivered) {
        summary.delivered += 1;
        summary.deliveredAmount += order.total;
      } else {
        summary.pending += 1;
        summary.pendingAmount += order.total;
      }
      if (order.status === "paid") summary.paidAmount += order.total;
      const matchesTab =
        tab === "pending" ? !delivered : tab === "complete" ? delivered : true;
      if (matchesTab) items.push(order);
    }

    res.json({
      success: true,
      data: {
        items,
        summary,
        tabCounts: {
          all: allOrders.length,
          pending: summary.pending,
          complete: summary.delivered,
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, error: "অর্ডারের তালিকা লোড করা যায়নি।" });
  }
});

router.patch("/admin/orders/:id/delivery", requireAdmin("orders:write"), async (req, res) => {
  try {
    const updated = await dbAdapter.setOrderDeliveryStatus(req.params.id, "complete");
    if (!updated) {
      res.status(404).json({ success: false, error: "অর্ডারটি পাওয়া যায়নি।" });
      return;
    }
    res.json({ success: true, data: { id: req.params.id, deliveryStatus: "complete" } });
  } catch {
    res.status(500).json({
      success: false,
      error: "ডেলিভারির অবস্থা আপডেট করা যায়নি।",
    });
  }
});

router.get("/admin/payments", requireAdmin("payments:read"), async (req, res) => {
  try {
    const filter = String(req.query.filter ?? "all");
    const query = String(req.query.q ?? "").trim().toLowerCase();
    const allOrders = await dbAdapter.getOrders();
    const summary = {
      collected: 0,
      onlinePaid: 0,
      codPaid: 0,
      codPending: 0,
      unpaid: 0,
      paidCount: 0,
      unpaidCount: 0,
    };
    const items: Order[] = [];

    for (const order of allOrders) {
      if (order.status === "paid") {
        summary.paidCount += 1;
        summary.collected += order.total;
        if (order.payment === "cod") summary.codPaid += order.total;
        else summary.onlinePaid += order.total;
      } else if (order.payment !== "cod") {
        summary.unpaidCount += 1;
        summary.unpaid += order.total;
      } else if (order.deliveryStatus === "complete") {
        summary.collected += order.total;
        summary.codPaid += order.total;
      } else {
        summary.codPending += order.total;
      }

      if (filter === "cod" && order.payment !== "cod") continue;
      if (filter === "online" && order.payment === "cod") continue;
      if (query) {
        const matchesQuery =
          String(order.name ?? "").toLowerCase().includes(query) ||
          String(order.phone ?? "").toLowerCase().includes(query) ||
          String(order.id ?? "").toLowerCase().includes(query) ||
          String(order.trxId ?? "").toLowerCase().includes(query) ||
          String(order.senderBank ?? "").toLowerCase().includes(query) ||
          String(order.district ?? "").toLowerCase().includes(query);
        if (!matchesQuery) continue;
      }
      items.push(publicOrder(order)!);
    }

    items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    res.json({ success: true, data: { items, summary } });
  } catch {
    res.status(500).json({ success: false, error: "পেমেন্টের তথ্য লোড করা যায়নি।" });
  }
});

// ── Delivery Zones & Payment Availability ─────────────────────────────────

function hasValidDeliveryZone(value: unknown): value is { district: string; fee: number } {
  if (!value || typeof value !== "object") return false;
  const zone = value as Record<string, unknown>;
  const district = typeof zone.district === "string" ? zone.district.trim() : "";
  const fee = Number(zone.fee);
  return (
    district.length > 0 &&
    district.length <= 80 &&
    Number.isInteger(fee) &&
    fee >= 0 &&
    fee <= 100000
  );
}

/**
 * Public: which payment methods the storefront may offer right now.
 * Gateways are usable only when their server-side credentials and the public
 * callback origins are configured — this lets the UI disable and label
 * unavailable options *before* the customer places an order, instead of
 * failing after checkout.
 */
router.get("/payments/availability", (_req, res) => {
  const publicApiUrl = getPublicOrigin("PUBLIC_API_URL");
  const publicAppUrl = getPublicOrigin("PUBLIC_APP_URL");
  const callbacksReady = Boolean(publicApiUrl && publicAppUrl);
  const sslcommerz = Boolean(
    callbacksReady &&
      process.env.SSLCOMMERZ_STORE_ID?.trim() &&
      process.env.SSLCOMMERZ_STORE_PASSWORD?.trim()
  );
  const sonali = Boolean(callbacksReady && getSonaliConfig());
  res.json({ success: true, data: { cod: true, sslcommerz, sonali } });
});

router.get("/delivery-zones", async (_req, res) => {
  try {
    const zones = await dbAdapter.getDeliveryZones();
    res.json({ success: true, data: zones });
  } catch (err) {
    console.error("[delivery-zones] list failed:", err);
    res.status(500).json({ success: false, error: "ডেলিভারি চার্জের তথ্য লোড করা যায়নি।" });
  }
});

router.get("/admin/delivery-zones", requireAdmin("catalog:read"), async (_req, res) => {
  try {
    res.json({ success: true, data: await dbAdapter.getDeliveryZones() });
  } catch (err) {
    console.error("[delivery-zones] admin list failed:", err);
    res.status(500).json({ success: false, error: "ডেলিভারি চার্জের তথ্য লোড করা যায়নি।" });
  }
});

router.post("/admin/delivery-zones", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const normalized = parseAdminFormInput(
      (req.body ?? {}) as Record<string, unknown>,
      "deliveryZones"
    );
    if (!hasValidDeliveryZone(normalized)) {
      res.status(400).json({ success: false, error: "জেলার নাম ও সঠিক ডেলিভারি চার্জ দিন।" });
      return;
    }
    const saved = await dbAdapter.upsertDeliveryZone({
      district: normalized.district.trim(),
      fee: Number(normalized.fee),
    });
    res.json({ success: true, data: saved });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err instanceof Error ? err.message : "ডেলিভারি চার্জ সংরক্ষণ করা যায়নি।",
    });
  }
});

router.post("/admin/delivery-zones/bulk", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const { items } = req.body as { items: unknown[] };
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
      res.status(400).json({ success: false, error: "১ থেকে ৫০০টি রেকর্ড সহ একবারে import করা যাবে।" });
      return;
    }
    const normalized = items.map((item) => {
      const zone = item as { district?: unknown; fee?: unknown };
      return {
        district: typeof zone.district === "string" ? zone.district.trim() : "",
        fee: Number(zone.fee),
      };
    });
    if (!normalized.every(hasValidDeliveryZone)) {
      res.status(400).json({ success: false, error: "প্রতিটি জেলার নাম ও সঠিক ডেলিভারি চার্জ দিন।" });
      return;
    }
    const results = await Promise.all(
      normalized.map((zone) => dbAdapter.upsertDeliveryZone(zone))
    );
    res.json({ success: true, data: results, count: results.length });
  } catch (err) {
    console.error("[delivery-zones] bulk import failed:", err);
    res.status(500).json({ success: false, error: "ডেলিভারি চার্জ import করা যায়নি।" });
  }
});

router.put("/admin/delivery-zones/:district", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const district = String(req.params.district ?? "").trim();
    const fee = Number((req.body as { fee?: unknown }).fee);
    if (!district || district.length > 80 || !Number.isInteger(fee) || fee < 0 || fee > 100000) {
      res.status(400).json({ success: false, error: "জেলার নাম ও সঠিক ডেলিভারি চার্জ দিন।" });
      return;
    }
    const existing = (await dbAdapter.getDeliveryZones()).some((z) => z.district === district);
    if (!existing) {
      res.status(404).json({ success: false, error: "এই জেলাটি পাওয়া যায়নি।" });
      return;
    }
    const saved = await dbAdapter.upsertDeliveryZone({ district, fee });
    res.json({ success: true, data: saved });
  } catch (err) {
    console.error("[delivery-zones] update failed:", err);
    res.status(500).json({ success: false, error: "ডেলিভারি চার্জ আপডেট করা যায়নি।" });
  }
});

router.delete("/admin/delivery-zones/:district", requireAdmin("catalog:write"), async (req, res) => {
  try {
    const district = String(req.params.district ?? "").trim();
    if (!district) {
      res.status(400).json({ success: false, error: "জেলার নাম দিন।" });
      return;
    }
    await dbAdapter.deleteDeliveryZone(district);
    res.json({ success: true, message: "ডেলিভারি এলাকা মুছে ফেলা হয়েছে।" });
  } catch (err) {
    console.error("[delivery-zones] delete failed:", err);
    res.status(500).json({ success: false, error: "ডেলিভারি এলাকা মুছে ফেলা যায়নি।" });
  }
});

export default router;
