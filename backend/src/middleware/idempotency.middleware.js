import IdempotencyKey from "../models/idempotencyModel.js";

/**
 * Atomic, tenant-scoped idempotency middleware preventing duplicate mutations
 * during concurrent network retries and offline sync replays.
 */
export const checkIdempotency = async (req, res, next) => {
  const rawKey = req.headers["x-idempotency-key"] || req.headers["idempotency-key"];
  const key = typeof rawKey === "string" ? rawKey.trim() : "";

  if (!key || req.method === "GET" || !req.vendor?._id) {
    return next();
  }

  const vendorId = req.vendor._id;
  const routePath = (req.baseUrl || "") + (req.path || "");

  try {
    // Atomically claim the key BEFORE invoking downstream handlers (eliminates TOCTOU races)
    try {
      await IdempotencyKey.create({
        key,
        vendor: vendorId,
        method: req.method,
        path: routePath,
        status: "processing",
      });
    } catch (createErr) {
      if (createErr?.code !== 11000) {
        throw createErr;
      }

      const existing = await IdempotencyKey.findOne({ key, vendor: vendorId });
      if (!existing) {
        return next();
      }

      // Reject key reuse across different endpoints/methods
      if (
        (existing.method && existing.method !== req.method) ||
        (existing.path && existing.path !== routePath)
      ) {
        return res.status(409).json({
          success: false,
          message: "Idempotency key was already used for a different request",
        });
      }

      if (existing.status === "processing") {
        return res.status(409).json({
          success: false,
          message: "A request with this idempotency key is currently in progress",
        });
      }

      return res.status(existing.statusCode || 200).json(existing.responseBody);
    }

    const originalJson = res.json.bind(res);
    let finalized = false;

    res.json = (body) => {
      if (!finalized) {
        finalized = true;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          IdempotencyKey.updateOne(
            { key, vendor: vendorId },
            {
              $set: {
                status: "completed",
                statusCode: res.statusCode,
                responseBody: body,
              },
            }
          ).catch((err) => {
            console.error("[Idempotency] Failed to finalize response snapshot:", err.message);
          });
        } else {
          // Release lock on 4xx/5xx so legitimate fixed retries can proceed
          IdempotencyKey.deleteOne({ key, vendor: vendorId, status: "processing" }).catch(() => {});
        }
      }
      return originalJson(body);
    };

    res.on("close", () => {
      if (!finalized && !res.writableEnded) {
        IdempotencyKey.deleteOne({ key, vendor: vendorId, status: "processing" }).catch(() => {});
      }
    });

    next();
  } catch (error) {
    console.error("[Idempotency] Middleware check failed:", error.message);
    next();
  }
};
