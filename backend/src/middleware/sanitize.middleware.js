import mongoSanitize from "express-mongo-sanitize";

/**
 * Express 5 compatible MongoDB injection sanitization middleware.
 * In Express 5, `req.query` is a getter that parses `req.url` into a brand-new
 * object on every access — mutating `req.query` in-place is silently discarded!
 * We read it once, sanitize a deep clone, and shadow the getter with a concrete value.
 */
export const sanitizeRequest = (req, res, next) => {
  if (req.body && typeof req.body === "object") {
    mongoSanitize.sanitize(req.body);
  }

  if (req.params && typeof req.params === "object") {
    mongoSanitize.sanitize(req.params);
  }

  const rawQuery = req.query;
  if (rawQuery && typeof rawQuery === "object") {
    const clonedQuery = { ...rawQuery };
    mongoSanitize.sanitize(clonedQuery);
    Object.defineProperty(req, "query", {
      value: clonedQuery,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }

  next();
};
