import { Router } from "express";
import {
  getProfile,
  updateProfile,
  updateLogo,
  getBanksList,
  resolveBankDetails,
  getPayoutSettings,
  updatePayoutSettings,
  updateStorefrontSettings,
  updateStorefrontBanner,
  verifyCustomDomain,
  removeCustomDomain,
  getDiscounts,
  createDiscount,
  deleteDiscount,
} from "../controllers/vendor.controller.js";
import { getBadgeCountsHandler } from "../controllers/badge.controller.js";
import { protect } from "../middleware/protect.js";
import { requireRole } from "../middleware/rbac.middleware.js";
import { uploadSingle } from "../middleware/upload.middleware.js";
import {
  updateProfileValidators,
  updateStorefrontSettingsValidators,
  createDiscountValidators,
  updatePayoutValidators,
} from "../validators/vendor.validators.js";
import { validate } from "../validators/auth.validators.js";

const vendorRouter = Router();

vendorRouter.use(protect);

vendorRouter.get("/badge-counts", getBadgeCountsHandler);
vendorRouter.get("/profile", getProfile);
vendorRouter.put(
  "/profile",
  requireRole("owner", "manager"),
  updateProfileValidators,
  validate,
  updateProfile
);
vendorRouter.put(
  "/logo",
  requireRole("owner", "manager"),
  uploadSingle,
  updateLogo
);

/* ── Storefront Settings & Customization Routes ─────────────────── */
vendorRouter.put(
  "/storefront-settings",
  requireRole("owner", "manager"),
  updateStorefrontSettingsValidators,
  validate,
  updateStorefrontSettings
);
vendorRouter.put(
  "/storefront-banner",
  requireRole("owner", "manager"),
  uploadSingle,
  updateStorefrontBanner
);
vendorRouter.post(
  "/custom-domain/verify",
  requireRole("owner"),
  verifyCustomDomain
);
vendorRouter.delete(
  "/custom-domain",
  requireRole("owner"),
  removeCustomDomain
);

/* ── Promotional Discounts & Campaigns ──────────────────────────── */
vendorRouter.get("/discounts", getDiscounts);
vendorRouter.post(
  "/discounts",
  requireRole("owner", "manager"),
  createDiscountValidators,
  validate,
  createDiscount
);
vendorRouter.delete(
  "/discounts/:discountId",
  requireRole("owner", "manager"),
  deleteDiscount
);

/* ── Payout & Bank Settlement Routes (Strictly Owner-Only) ──────── */
vendorRouter.get("/payout", requireRole("owner"), getPayoutSettings);
vendorRouter.get("/payout/banks", requireRole("owner"), getBanksList);
vendorRouter.post("/payout/resolve", requireRole("owner"), resolveBankDetails);
vendorRouter.put(
  "/payout",
  requireRole("owner"),
  updatePayoutValidators,
  validate,
  updatePayoutSettings
);

export default vendorRouter;
