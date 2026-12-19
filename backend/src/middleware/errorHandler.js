import { sendError } from "../utils/apiResponse.js";

/* ── 404 Not Found ─────────────────────────────────────────── */
export const notFound = (req, res, next) => {
  const err = new Error(`Route not found: ${req.originalUrl}`);
  err.statusCode = 404;
  next(err);
};

/* ── Global Error Handler ───────────────────────────────────── */
export const errorHandler = (err, req, res, next) => {
  // Never write headers again if streaming response already started (e.g., CSV export)
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err.statusCode || err.status || 500;
  let message = err.message || "Internal Server Error";
  let errors = null;

  /* ── Handle specific error types ───────────────────────── */
  if (err.name === "CastError" || err.name === "BSONError") {
    statusCode = 400;
    message = err.path ? `Invalid ${err.path}` : "Invalid identifier format";
  }

  if (err.name === "ValidationError") {
    statusCode = 400;
    message = "Validation failed";
    errors = Object.fromEntries(
      Object.entries(err.errors || {}).map(([field, error]) => [
        field,
        error.message,
      ])
    );
  }

  if (err.code === 11000) {
    statusCode = 409;
    const keyValue =
      err.keyValue ||
      (err.keyPattern
        ? Object.fromEntries(Object.keys(err.keyPattern).map((k) => [k, ""]))
        : {});
    const field = Object.keys(keyValue)[0] || "record";

    if (field === "handle") {
      message = "That store handle is already taken. Try another.";
    } else if (field === "phone") {
      message = "A store is already registered with this phone number.";
    } else if (field === "email") {
      message = "An account is already registered with this email.";
    } else {
      message = `A record with this ${field} already exists.`;
    }
  }

  if (err.name === "VersionError") {
    statusCode = 409;
    message = "This record was updated by another request. Please refresh and try again.";
  }

  if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
    statusCode = 401;
    message =
      err.name === "TokenExpiredError"
        ? "Your session has expired. Please login again."
        : "Invalid authentication token";

    res.cookie("access_token", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      maxAge: 0,
    });
  }

  if (err.name === "MulterError") {
    statusCode = 400;
    if (err.code === "LIMIT_FILE_SIZE") {
      message = "File too large. Maximum allowed image size is 8MB per file.";
    } else if (err.code === "LIMIT_FILE_COUNT") {
      message = "Too many files. Maximum 5 images allowed per upload.";
    } else {
      message = `Upload error: ${err.message}`;
    }
  }

  /* ── Always log 500s in production too (mask only client-facing message) ── */
  if (statusCode >= 500) {
    console.error(
      JSON.stringify({
        level: "error",
        statusCode,
        method: req.method,
        path: req.originalUrl,
        message: err.message,
        stack: err.stack,
        timestamp: new Date().toISOString(),
      })
    );
    if (process.env.NODE_ENV === "production") {
      message = "An unexpected server error occurred. Please try again later.";
    }
  } else if (process.env.NODE_ENV !== "production") {
    console.error(`\n❌ ERROR [${statusCode}]: ${message}`);
    if (errors) console.error("Field errors:", errors);
  }

  return sendError(res, message, statusCode, errors);
};
