import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  initializeUpgrade,
  verifyUpgrade,
  paystackWebhook,
  getCurrentSubscription,
  checkSubscriptionLifecycle,
} from "../controllers/subscription.controller.js";
import { protect, restrictTo } from "../middleware/protect.js";
import { requireRole } from "../middleware/rbac.middleware.js";

const subscriptionRouter = Router();

const subscriptionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, message: "Too many billing requests. Please try again later." },
  validate: { forwardedHeader: false },
});

// Webhook doesn't require authentication (Paystack sends it)
subscriptionRouter.post("/webhook", paystackWebhook);

// Protect & rate-limit the rest
subscriptionRouter.use(protect, subscriptionLimiter);

subscriptionRouter.post("/initialize", requireRole("owner"), initializeUpgrade);
subscriptionRouter.post("/verify", requireRole("owner"), verifyUpgrade);
subscriptionRouter.get("/current", getCurrentSubscription);
subscriptionRouter.post("/check-lifecycle", restrictTo("admin"), checkSubscriptionLifecycle);

export default subscriptionRouter;


