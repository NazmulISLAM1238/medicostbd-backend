/**
 * MediCostBD Backend Server
 * ==========================
 * Standalone Express API server that serves all /api/* endpoints.
 * Supports MySQL, MongoDB, hybrid, and persistent JSON file fallback.
 *
 * Frontend (medicostbd-A-F) connects to this via VITE_API_BASE_URL or Vite proxy.
 */
import type { Request, Response } from "express";
import "dotenv/config";
import express from "express";
import cors from "cors";
import { dbAdapter, initializeDatabases } from "./db/db-adapter.js";
import apiRoutes from "./routes/api.js";
import { sonaliSimulationEnabled, sonaliSimulationRoutes } from "./routes/sonali-sim.js";
import { startBundleReminderScheduler } from "./services/bundle-reminder.service.js";
import { provisionDemoCustomer } from "./services/demo-customer.service.js";
import { validateAdminConfiguration } from "./services/admin-rbac.service.js";
import {
  getAllowedOrigins,
  isAllowedAdminOrigin,
  isAllowedApiOrigin,
} from "./services/api-origin.js";

const PORT = Number(process.env.PORT || 8000);

async function createApp() {
  validateAdminConfiguration();
  if (
    process.env.NODE_ENV === "production" &&
    (!process.env.SESSION_SECRET?.trim() ||
      process.env.SESSION_SECRET.trim().length < 32)
  ) {
    throw new Error(
      "SESSION_SECRET must contain at least 32 characters in production."
    );
  }
  const app = express();
  const configuredAdminHost = process.env.ADMIN_HOST?.trim().toLowerCase();
  app.disable("x-powered-by");
  // Trust one reverse proxy (nginx/ALB/…) so req.ip reflects the real client.
  app.set("trust proxy", 1);

  // ── Security headers ────────────────────────────────────────────────
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });

  // ── CORS Configuration ──────────────────────────────────────────────────
  const allowedOrigins = getAllowedOrigins(process.env.CORS_ORIGIN);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (e.g., mobile apps, curl, Postman)
        if (
          !origin ||
          allowedOrigins.includes(origin) ||
          isAllowedAdminOrigin(origin, configuredAdminHost)
        ) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "Accept"],
    })
  );

  // ── Body Parsing ────────────────────────────────────────────────────────
  // Medical documents carry base64 payloads up to 5 MB — give that route a
  // larger limit first (parsers after the first skip already-parsed bodies).
  app.use("/api/documents", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false }));

  // ── Initialize Databases ────────────────────────────────────────────────
  const dbStatus = await initializeDatabases();
  const demoPassword = process.env.DEMO_CUSTOMER_PASSWORD;
  const demoPhone = process.env.DEMO_CUSTOMER_PHONE?.trim();
  if (demoPassword) {
    await provisionDemoCustomer();
  } else if (demoPhone || process.env.DEMO_CUSTOMER_ID?.trim()) {
    console.warn(
      "[MediCostBD Backend] Demo customer is disabled; configure DEMO_CUSTOMER_PASSWORD."
    );
  }
  startBundleReminderScheduler();

  app.use("/api", (req, res, next) => {
    const origin = req.get("origin");
    const isAdminApiRequest = req.path.startsWith("/admin");
    const isPaymentCallback =
      req.path.startsWith("/payments/sslcommerz/") ||
      req.path.startsWith("/payments/sonali/") ||
      req.path.startsWith("/sonali-sim/");
    if (
      origin &&
      !isAllowedApiOrigin(
        origin,
        allowedOrigins,
        isAdminApiRequest,
        configuredAdminHost
      ) &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !isPaymentCallback
    ) {
      res.status(403).json({ success: false, error: "Request origin is not allowed." });
      return;
    }
    if (
      isAdminApiRequest &&
      origin &&
      !isAllowedAdminOrigin(origin, configuredAdminHost)
    ) {
      res.status(403).json({
        success: false,
        error: "Admin API requests are restricted to the admin subdomain.",
      });
      return;
    }

    const status = dbAdapter.getStatus();
    if (
      process.env.NODE_ENV === "production" &&
      !status.mysqlConnected &&
      !status.mongoConnected &&
      req.path !== "/health"
    ) {
      res.status(503).json({
        success: false,
        error: "Persistent database is unavailable.",
      });
      return;
    }
    next();
  });

  // ── Local SPG simulator (development only; never in production) ────────
  if (sonaliSimulationEnabled()) {
    console.warn(
      "[MediCostBD Backend] SONALI_SIMULATION=true — local Sonali gateway simulator mounted at /api/sonali-sim (not for production)."
    );
    app.use("/api/sonali-sim", sonaliSimulationRoutes);
  }

  // ── API Routes ──────────────────────────────────────────────────────────
  app.use("/api", apiRoutes);

  // ── Root info endpoint ──────────────────────────────────────────────────
  app.get("/", (_req, res) => {
    res.json({
      name: "MediCostBD Backend API",
      version: "1.0.0",
      status: "running",
      db: dbStatus.activeDriver,
      endpoints: {
        catalog: "/api/catalog",
        hospitals: "/api/hospitals",
        doctors: "/api/doctors",
        medicines: "/api/medicines",
        knowledgeBase: "/api/knowledge-base",
        orders: "/api/orders",
        appointments: "/api/appointments",
        bundles: "/api/bundles",
        rxVerifications: "/api/rx-verifications",
        auth: {
          requestRegistrationOtp: "POST /api/auth/register/request-otp",
          verifyRegistrationOtp: "POST /api/auth/register/verify-otp",
          login: "POST /api/auth/login",
          me: "GET /api/auth/me",
          logout: "POST /api/auth/logout",
        },
        payments: {
          sslcommerz: "POST /api/payments/sslcommerz/init",
        },
        health: "/api/health",
        ai: {
          status: "/api/ai/status",
          analyzeSymptom: "POST /api/ai/analyze-symptom",
          medicineInfo: "POST /api/ai/medicine-info",
          chat: "POST /api/ai/chat",
          hospitalAdvice: "POST /api/ai/hospital-advice",
        },
      },
    });
  });

  return { app, dbStatus, allowedOrigins };
}

const appPromise = createApp();

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  const { app } = await appPromise;
  app(req, res);
}

if (process.env.VERCEL === "1") {
  void appPromise.catch((err) => {
    console.error("[MediCostBD Backend] Failed to initialize:", err);
  });
} else {
  void appPromise
    .then(({ app, dbStatus, allowedOrigins }) =>
      app.listen(PORT, "0.0.0.0", () => {
        console.log(`
╔══════════════════════════════════════════════════════════════╗
║                  MediCostBD Backend API                     ║
╠══════════════════════════════════════════════════════════════╣
║  Server:    http://localhost:${PORT}                       ║
║  API Base:  http://localhost:${PORT}/api                   ║
║  Database:  ${dbStatus.activeDriver.padEnd(42)}║
║  CORS:      ${allowedOrigins.join(", ").slice(0, 42).padEnd(42)}║
╚══════════════════════════════════════════════════════════════╝
    `);
      })
    )
    .catch((err) => {
      console.error("[MediCostBD Backend] Failed to start:", err);
      process.exit(1);
    });
}
