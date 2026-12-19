import Subscription, { PLAN_PRICES } from "../models/subscriptionModel.js";
import Vendor from "../models/vendorModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import {
  initializeTransaction,
  verifyTransaction,
  verifyWebhookSignature,
} from "../services/paystack.service.js";
import { createNotification } from "../services/notification.service.js";
import {
  syncVendorSubscription,
  invalidateVendorSyncCache,
  processAllSubscriptionExpiries,
} from "../services/subscription.service.js";
import {
  claimPaymentReference,
  markPaymentClaimSucceeded,
  releasePaymentClaim,
  creditInvoicePayment,
  fromKobo,
} from "../services/paymentLedger.service.js";
import { getPrimaryFrontendUrl } from "../utils/html.js";

function isValidPaidPlan(plan) {
  return (
    typeof plan === "string" &&
    Object.prototype.hasOwnProperty.call(PLAN_PRICES, plan) &&
    plan !== "maison" &&
    PLAN_PRICES[plan] > 0
  );
}

/**
 * Initialize a subscription upgrade/payment
 * POST /api/subscriptions/initialize
 */
export const initializeUpgrade = asyncHandler(async (req, res) => {
  const { plan } = req.body;
  const vendor = req.vendor;

  if (!plan || !Object.prototype.hasOwnProperty.call(PLAN_PRICES, plan)) {
    return sendError(res, "Invalid subscription plan selected", 400);
  }

  const amount = PLAN_PRICES[plan] * 100; // Paystack expects amount in kobo

  // If free plan, no need to initialize payment - downgrade immediately
  if (amount === 0) {
    if (plan === "maison") {
      return sendError(res, "Please contact sales for The Maison plan", 400);
    }

    vendor.subscriptionPlan = plan;
    vendor.subscriptionStatus = "active";
    await vendor.save();

    await Subscription.findOneAndUpdate(
      { vendor: vendor._id },
      {
        plan,
        status: "active",
        isTrial: false,
        expiryNoticeSent: false,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
      },
      { upsert: true }
    );

    invalidateVendorSyncCache(vendor._id);

    return sendSuccess(res, { isFree: true, plan }, `Successfully changed to ${plan} plan`);
  }

  const frontendUrl = getPrimaryFrontendUrl();
  const paystackData = await initializeTransaction({
    email: vendor.email || `vendor-${vendor._id}@tryvendra.ng`,
    amount,
    callback_url: `${frontendUrl}/dashboard/settings?tab=billing&sub_plan=${encodeURIComponent(plan)}`,
    metadata: {
      kind: "subscription",
      vendorId: vendor._id.toString(),
      plan,
      expectedAmountKobo: amount,
    },
  });

  return sendSuccess(res, { ...paystackData, amountKobo: amount, plan }, "Payment initialized successfully");
});

/**
 * Activate a paid subscription atomically & idempotently via PaymentTransaction ledger.
 */
async function activatePaidSubscription({
  vendorId,
  plan,
  paymentData,
  notificationTitle = "Subscription Upgraded",
  notificationMessage,
}) {
  if (!isValidPaidPlan(plan)) {
    const err = new Error("Invalid subscription plan in payment metadata");
    err.statusCode = 400;
    throw err;
  }

  const expectedKobo = PLAN_PRICES[plan] * 100;
  const paidKobo = Math.round(Number(paymentData.amount) || 0);
  const currency = String(paymentData.currency || "NGN").toUpperCase();

  if (currency !== "NGN") {
    const err = new Error(`Unsupported payment currency: ${currency}`);
    err.statusCode = 400;
    throw err;
  }

  if (paidKobo < expectedKobo) {
    const err = new Error(
      `Paid amount (₦${fromKobo(paidKobo).toLocaleString("en-NG")}) is less than required ${plan} plan price (₦${PLAN_PRICES[plan].toLocaleString("en-NG")})`
    );
    err.statusCode = 400;
    throw err;
  }

  const claim = await claimPaymentReference({
    reference: paymentData.reference,
    kind: "subscription",
    vendorId,
    entityId: vendorId,
    plan,
    amountKobo: paidKobo,
    currency,
    channel: paymentData.channel || "card",
  });

  if (!claim.claimed) {
    if (
      claim.existing &&
      claim.existing.kind === "subscription" &&
      claim.existing.vendor?.toString() === vendorId.toString() &&
      claim.existing.plan === plan
    ) {
      return { alreadyProcessed: true, plan };
    }
    const err = new Error("This payment reference has already been used");
    err.statusCode = 409;
    throw err;
  }

  try {
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) {
      const err = new Error("Vendor not found");
      err.statusCode = 404;
      throw err;
    }

    vendor.subscriptionPlan = plan;
    vendor.subscriptionStatus = "active";
    await vendor.save();

    const now = new Date();
    const subscriptionPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await Subscription.findOneAndUpdate(
      { vendor: vendor._id },
      {
        plan,
        status: "active",
        isTrial: false,
        expiryNoticeSent: false,
        cancelAtPeriodEnd: false,
        paystackCustomerCode: paymentData.customer?.customer_code,
        currentPeriodStart: now,
        currentPeriodEnd: subscriptionPeriodEnd,
      },
      { upsert: true, new: true }
    );

    await markPaymentClaimSucceeded(paymentData.reference);
    invalidateVendorSyncCache(vendor._id);

    await createNotification(vendor._id, {
      title: notificationTitle,
      message:
        notificationMessage ||
        `Your account has been upgraded to the ${plan} plan.`,
      type: "subscription",
      actionUrl: `/dashboard/settings?tab=billing`,
    }).catch(() => {});

    return { alreadyProcessed: false, plan };
  } catch (err) {
    await releasePaymentClaim(paymentData.reference);
    throw err;
  }
}

/**
 * Verify a payment and upgrade subscription
 * POST /api/subscriptions/verify
 */
export const verifyUpgrade = asyncHandler(async (req, res) => {
  const { reference } = req.body;

  if (!reference) {
    return sendError(res, "Transaction reference is required", 400);
  }

  const paymentData = await verifyTransaction(reference);

  if (!paymentData || paymentData.status !== "success") {
    return sendError(res, "Payment was not successful", 400);
  }

  const { vendorId, plan } = paymentData.metadata || {};

  if (!vendorId || !plan) {
    return sendError(res, "Invalid payment metadata", 400);
  }

  if (vendorId.toString() !== req.vendor._id.toString()) {
    return sendError(res, "Unauthorized transaction verification", 403);
  }

  const result = await activatePaidSubscription({
    vendorId: req.vendor._id,
    plan,
    paymentData,
    notificationTitle: "Subscription Upgraded",
    notificationMessage: `Your account has been upgraded to the ${plan} plan.`,
  });

  return sendSuccess(
    res,
    { plan: result.plan, alreadyProcessed: result.alreadyProcessed },
    result.alreadyProcessed
      ? `Subscription already upgraded to ${result.plan} plan`
      : `Successfully upgraded to ${result.plan} plan`
  );
});

/**
 * Webhook handler for Paystack events
 * POST /api/subscriptions/webhook
 */
export const paystackWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers["x-paystack-signature"];
  const rawPayload = req.rawBody || JSON.stringify(req.body);
  const isValid = verifyWebhookSignature(signature, rawPayload);

  if (!isValid) {
    console.warn("[Paystack Webhook] Signature verification failed");
    return res.status(401).send("Invalid signature");
  }

  const event = req.body;

  if (event.event === "charge.success") {
    const paymentData = event.data;
    const metadata = paymentData?.metadata || {};

    // Mutually exclusive routing: Invoice OR Subscription
    if (metadata.invoiceId) {
      const currency = String(paymentData.currency || "NGN").toUpperCase();
      if (currency !== "NGN") {
        console.warn(`[Paystack Webhook] Ignoring non-NGN invoice charge (${currency})`);
        return res.status(200).send("Ignored unsupported currency");
      }

      const paidNaira = fromKobo(paymentData.amount);
      try {
        await creditInvoicePayment({
          invoiceId: metadata.invoiceId,
          reference: paymentData.reference,
          amountNaira: paidNaira,
          channel: paymentData.channel || "card",
          paidAt: paymentData.paid_at ? new Date(paymentData.paid_at) : new Date(),
          verifiedBy: "paystack",
          notes: `Online checkout via ${paymentData.channel || "card"}`,
          useGlobalLedger: true,
          sendNotifications: true,
        });
      } catch (err) {
        // Non-transient business errors (cancelled/not found/duplicate) should ack 200;
        // transient DB errors return 500 so Paystack retries.
        if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
          console.warn("[Invoice Webhook Skipped]", err.message);
        } else {
          console.error("[Invoice Webhook Transient Error]", err);
          return res.status(500).send("Transient error processing webhook");
        }
      }
    } else if (metadata.vendorId && metadata.plan) {
      try {
        await activatePaidSubscription({
          vendorId: metadata.vendorId,
          plan: metadata.plan,
          paymentData,
          notificationTitle: "Subscription Renewed",
          notificationMessage: `Your subscription for the ${metadata.plan} plan has been successfully renewed.`,
        });
      } catch (err) {
        if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
          console.warn("[Subscription Webhook Skipped]", err.message);
        } else {
          console.error("[Subscription Webhook Transient Error]", err);
          return res.status(500).send("Transient error processing webhook");
        }
      }
    }
  } else if (event.event === "subscription.disable" || event.event === "subscription.not_renew") {
    const customerCode = event.data?.customer?.customer_code;
    if (customerCode) {
      const sub = await Subscription.findOneAndUpdate(
        { paystackCustomerCode: customerCode },
        { $set: { cancelAtPeriodEnd: true } },
        { new: true }
      );
      if (sub) {
        invalidateVendorSyncCache(sub.vendor);
      }
    }
  } else if (event.event === "invoice.payment_failed") {
    const customerCode = event.data?.customer?.customer_code;
    if (customerCode) {
      const sub = await Subscription.findOneAndUpdate(
        { paystackCustomerCode: customerCode },
        { $set: { status: "past_due" } },
        { new: true }
      );
      if (sub) {
        await Vendor.updateOne(
          { _id: sub.vendor },
          { $set: { subscriptionStatus: "past_due" } }
        );
        invalidateVendorSyncCache(sub.vendor);
        await createNotification(sub.vendor, {
          title: "Subscription Payment Failed",
          message:
            "Your recent subscription renewal payment failed. Please update your billing details to avoid losing paid features.",
          type: "subscription",
          actionUrl: "/dashboard/settings?tab=billing",
        }).catch(() => {});
      }
    }
  } else if (event.event === "refund.processed") {
    console.info("[Paystack Webhook] Refund processed:", event.data?.transaction_reference);
  }

  return res.status(200).send("Webhook received");
});

/**
 * Get current subscription details
 * GET /api/subscriptions/current
 */
export const getCurrentSubscription = asyncHandler(async (req, res) => {
  await syncVendorSubscription(req.vendor._id, true);

  let subscription = await Subscription.findOne({ vendor: req.vendor._id });
  if (!subscription) {
    subscription = {
      plan: req.vendor.subscriptionPlan || "free",
      status: req.vendor.subscriptionStatus || "active",
      isTrial: false,
      currentPeriodEnd: null,
    };
  }

  return sendSuccess(res, subscription);
});

/**
 * Admin / Cron Trigger: Sweep all subscriptions for expiry and warnings
 * POST /api/subscriptions/check-lifecycle
 */
export const checkSubscriptionLifecycle = asyncHandler(async (req, res) => {
  const results = await processAllSubscriptionExpiries();
  return sendSuccess(res, results, "Subscription lifecycle sweep completed");
});
export const triggerLifecycleCheck = checkSubscriptionLifecycle;
