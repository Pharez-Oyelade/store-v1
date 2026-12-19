import { sendError } from "../utils/apiResponse.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Routes that receive cross-site server-to-server webhooks or intentionally public unauthenticated posts
const CSRF_EXEMPT_PREFIXES = [
  "/api/webhook",
  "/api/subscriptions/webhook",
  "/api/invoices/webhook",
  "/api/whatsapp/webhook",
  "/api/storefront/",
  "/api/invoices/public/",
  "/api/contact",
  "/api/newsletter",
];

/**
 * Defense-in-depth CSRF protection for cookie-authenticated state-changing endpoints
 * (critical when auth cookies use SameSite=None in production).
 */
export function createCsrfMiddleware(allowedOrigins = []) {
  const originSet = new Set(
    allowedOrigins.map((o) => String(o).trim().replace(/\/$/, "").toLowerCase())
  );

  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();

    // Only enforce when an authentication cookie is present
    if (!req.cookies?.access_token) return next();

    const path = req.originalUrl || req.url || "";
    if (CSRF_EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return next();
    }

    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;
    const xRequestedWith = req.headers["x-requested-with"];

    const checkAllowedOrigin = (urlStr) => {
      if (!urlStr) return false;
      try {
        const normalized = new URL(urlStr).origin.toLowerCase();
        return originSet.has(normalized);
      } catch {
        return false;
      }
    };

    // If browser sent Origin, it MUST match our allowlist
    if (originHeader) {
      if (!checkAllowedOrigin(originHeader)) {
        return sendError(res, "Cross-site request blocked (invalid origin)", 403);
      }
      return next();
    }

    // If no Origin, accept matching Referer or explicit custom header (cannot be forged cross-origin without CORS preflight)
    if (checkAllowedOrigin(refererHeader) || xRequestedWith === "XMLHttpRequest") {
      return next();
    }

    // In non-production allow server-side tests/tools without browser Origin/Referer
    if (process.env.NODE_ENV !== "production") {
      return next();
    }

    return sendError(res, "Cross-site request blocked (missing CSRF validation)", 403);
  };
}
