import "dotenv/config"; // load first
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";

import validateEnv from "./src/config/env.js";
import connectDB from "./src/config/db.js";
import { sanitizeRequest } from "./src/middleware/sanitize.middleware.js";
import { createCsrfMiddleware } from "./src/middleware/csrf.middleware.js";
import { notFound, errorHandler } from "./src/middleware/errorHandler.js";
import { initCronJobs, stopCronJobs } from "./src/jobs/cron.js";
import { closePdfBrowser } from "./src/services/pdf.service.js";

/* ── Route Imports ──────────────────────────────────────────────── */
import authRouter from "./src/routes/auth.routes.js";
import vendorRouter from "./src/routes/vendor.routes.js";
import productRouter from "./src/routes/product.routes.js";
import orderRouter from "./src/routes/order.routes.js";
import customerRouter from "./src/routes/customer.routes.js";
import analyticsRouter from "./src/routes/analytics.routes.js";
import storefrontRouter from "./src/routes/storefront.routes.js";
import supplierRouter from "./src/routes/supplier.routes.js";
import subscriptionRouter from "./src/routes/subscription.routes.js";
import notificationRouter from "./src/routes/notification.routes.js";
import adminRouter from "./src/routes/admin.routes.js";
import customRequestRouter from "./src/routes/customRequest.routes.js";
import contactRouter from "./src/routes/contact.routes.js";
import newsletterRouter from "./src/routes/newsletter.routes.js";
import teamRouter from "./src/routes/team.routes.js";
import invoiceRouter from "./src/routes/invoice.routes.js";
import whatsappWebhookRouter from "./src/routes/whatsappWebhook.routes.js";
import { paystackWebhook } from "./src/controllers/subscription.controller.js";

validateEnv();

const app = express();
app.set("trust proxy", 1);

/* ── Security ───────────────────────────────────────────────────── */
app.use(helmet());

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map((url) => url.trim().replace(/\/$/, ""))
  .filter((url) => url && url !== "*");

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      console.warn(`[CORS] Blocked request from unauthorized origin: ${origin}`);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "x-idempotency-key",
      "X-Idempotency-Key",
      "idempotency-key",
      "Idempotency-Key",
    ],
    exposedHeaders: ["x-idempotency-key", "X-Idempotency-Key"],
  })
);

/* ── Rate Limiters ──────────────────────────────────────────────── */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  message: { success: false, message: "Too many requests, please slow down." },
  validate: { forwardedHeader: false },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skipSuccessfulRequests: true,
  message: { success: false, message: "Too many login attempts. Try again later." },
  validate: { forwardedHeader: false },
});

// Forgot-password always returns 200 to prevent enumeration, so skipSuccessfulRequests MUST be false
const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: false,
  message: { success: false, message: "Too many password reset requests. Please try again in 15 minutes." },
  validate: { forwardedHeader: false },
});

const publicFormLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: "Too many submissions. Please try again later." },
  validate: { forwardedHeader: false },
});

const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, message: "Too many admin requests. Please slow down." },
  validate: { forwardedHeader: false },
});

const storefrontLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { success: false, message: "Too many storefront requests. Please try again later." },
  validate: { forwardedHeader: false },
});

/* ── Body Parsing & Sanitization ────────────────────────────────── */
app.use(
  express.json({
    limit: "1mb",
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());
app.use(sanitizeRequest);
app.use(createCsrfMiddleware(allowedOrigins));

if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}

/* ── Health Check ───────────────────────────────────────────────── */
app.get("/health", (req, res) => {
  const isDbConnected = mongoose.connection.readyState === 1;
  const status = isDbConnected ? 200 : 503;
  res.status(status).json({
    success: isDbConnected,
    status: isDbConnected ? "healthy" : "degraded",
    message: isDbConnected ? "Vendra API is running" : "Database disconnected",
    database: isDbConnected ? "connected" : "disconnected",
    timestamp: new Date().toISOString(),
  });
});

/* ── API Routes ─────────────────────────────────────────────────── */
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);
app.use("/api/auth/forgot-password", passwordResetLimiter);
app.use("/api/auth/reset-password", passwordResetLimiter);

app.use("/api/auth", authRouter);
app.use("/api/vendor", apiLimiter, vendorRouter);
app.use("/api/products", apiLimiter, productRouter);
app.use("/api/orders", apiLimiter, orderRouter);
app.use("/api/invoices", invoiceRouter);
app.use("/api/custom-requests", apiLimiter, customRequestRouter);
app.use("/api/customers", apiLimiter, customerRouter);
app.use("/api/suppliers", apiLimiter, supplierRouter);
app.use("/api/analytics", apiLimiter, analyticsRouter);
app.use("/api/subscriptions", subscriptionRouter);
app.post("/api/webhook", paystackWebhook);
app.use("/api/notifications", apiLimiter, notificationRouter);
app.use("/api/contact", publicFormLimiter, contactRouter);
app.use("/api/newsletter", publicFormLimiter, newsletterRouter);
app.use("/api/storefront", storefrontLimiter, storefrontRouter);
app.use("/api/team", apiLimiter, teamRouter);
app.use("/api/admin", adminLimiter, adminRouter);
app.use("/api/whatsapp", whatsappWebhookRouter);

/* ── Error Handling (must be LAST) ──────────────────────────────── */
app.use(notFound);
app.use(errorHandler);

/* ── Start Server & Graceful Shutdown ───────────────────────────── */
const PORT = parseInt(process.env.PORT || "5000", 10);
let server = null;
let isShuttingDown = false;

async function startServer() {
  await connectDB();
  server = app.listen(PORT, () => {
    console.log(`✅ Vendra API running on http://localhost:${PORT}`);
    initCronJobs();
  });
}

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 ${signal} received. Closing HTTP server, cron jobs, browser, and database...`);

  const forceTimer = setTimeout(() => {
    console.error("Forcefully shutting down after timeout.");
    process.exit(1);
  }, 10000);
  forceTimer.unref?.();

  try {
    stopCronJobs();
    await closePdfBrowser().catch(() => {});
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close(false);
    }
    console.log("Graceful shutdown complete.");
    process.exit(0);
  } catch (err) {
    console.error("Error during graceful shutdown:", err.message);
    process.exit(1);
  }
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] Unhandled Promise Rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[FATAL] Uncaught Exception:", err);
  gracefulShutdown("uncaughtException");
});

if (process.env.NODE_ENV !== "test") {
  startServer().catch((err) => {
    console.error("❌ Failed to start Vendra API:", err);
    process.exit(1);
  });
}

export default app;
