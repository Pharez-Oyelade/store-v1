import Subscription from "../models/subscriptionModel.js";
import Vendor from "../models/vendorModel.js";
import { createNotification } from "./notification.service.js";
import {
  sendSubscriptionExpiringEmail,
  sendSubscriptionExpiredEmail,
} from "./email.service.js";

const SYNC_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes TTL
const MAX_CACHE_ENTRIES = 5000;
const vendorSyncCache = new Map();

function setCacheEntry(key, value) {
  if (vendorSyncCache.has(key)) {
    vendorSyncCache.delete(key);
  } else if (vendorSyncCache.size >= MAX_CACHE_ENTRIES) {
    // Evict oldest LRU entry
    const oldestKey = vendorSyncCache.keys().next().value;
    if (oldestKey !== undefined) vendorSyncCache.delete(oldestKey);
  }
  vendorSyncCache.set(key, value);
}

export function invalidateVendorSyncCache(vendorId) {
  if (vendorId) {
    vendorSyncCache.delete(vendorId.toString());
  }
}

export function clearAllVendorSyncCache() {
  vendorSyncCache.clear();
}

/**
 * Evaluates and synchronizes a vendor's subscription status in real-time.
 * Uses atomic conditional updates so concurrent requests / cron sweeps never
 * send duplicate downgrade or expiry notices.
 * Returns { plan, status } when synced so protect.js stays fresh in-memory.
 */
export async function syncVendorSubscription(vendorId, force = false) {
  if (!vendorId) return null;

  const key = vendorId.toString();
  const cached = vendorSyncCache.get(key);
  if (!force && cached && Date.now() - cached.syncedAt < SYNC_CACHE_TTL_MS) {
    return { plan: cached.plan, status: cached.status };
  }

  try {
    const sub = await Subscription.findOne({ vendor: vendorId });
    if (!sub) return null;

    const now = new Date();

    // 1. Atomically downgrade expired paid plan or trial
    if (sub.currentPeriodEnd && sub.currentPeriodEnd < now && sub.plan !== "free") {
      const prevPlan = sub.plan;
      const downgraded = await Subscription.findOneAndUpdate(
        {
          _id: sub._id,
          plan: { $ne: "free" },
          currentPeriodEnd: { $lt: now },
        },
        {
          $set: {
            plan: "free",
            status: "active",
            isTrial: false,
            currentPeriodStart: now,
            currentPeriodEnd: null,
            expiryNoticeSent: false,
          },
        },
        { new: true }
      );

      if (downgraded) {
        const vendor = await Vendor.findByIdAndUpdate(
          vendorId,
          { subscriptionPlan: "free", subscriptionStatus: "active" },
          { new: true }
        );

        await createNotification(vendorId, {
          title: "Subscription Ended — Moved to Free Plan",
          message: `Your ${prevPlan.toUpperCase()} plan${sub.isTrial ? " trial" : ""} has expired. Your store is now on the Free Plan (5 products, 5 orders/mo).`,
          type: "subscription",
          actionUrl: "/dashboard/settings?tab=billing",
        }).catch(() => {});

        if (vendor?.email) {
          sendSubscriptionExpiredEmail(vendor.email, {
            businessName: vendor.businessName,
            plan: prevPlan.charAt(0).toUpperCase() + prevPlan.slice(1),
          }).catch(() => {});
        }

        setCacheEntry(key, { syncedAt: Date.now(), plan: "free", status: "active" });
        return { plan: "free", status: "active" };
      }
    }

    // 2. Atomically flag & dispatch pre-expiry warning (3 days or less remaining)
    if (
      sub.currentPeriodEnd &&
      sub.currentPeriodEnd > now &&
      sub.plan !== "free" &&
      !sub.expiryNoticeSent
    ) {
      const diffMs = sub.currentPeriodEnd.getTime() - now.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      if (diffDays <= 3) {
        const claimedNotice = await Subscription.findOneAndUpdate(
          { _id: sub._id, expiryNoticeSent: false },
          { $set: { expiryNoticeSent: true } },
          { new: true }
        );

        if (claimedNotice) {
          const vendor = await Vendor.findById(vendorId);
          const planLabel = sub.plan.charAt(0).toUpperCase() + sub.plan.slice(1);

          await createNotification(vendorId, {
            title: "Subscription Expiring Soon",
            message: `Your ${planLabel} plan ${sub.isTrial ? "trial " : ""}expires in ${diffDays} day(s). Renew in Settings to keep uninterrupted access to your plan features.`,
            type: "subscription",
            actionUrl: "/dashboard/settings?tab=billing",
          }).catch(() => {});

          if (vendor?.email) {
            sendSubscriptionExpiringEmail(vendor.email, {
              businessName: vendor.businessName,
              plan: planLabel,
              daysLeft: diffDays,
            }).catch(() => {});
          }
        }
      }
    }

    setCacheEntry(key, { syncedAt: Date.now(), plan: sub.plan, status: sub.status });
    return { plan: sub.plan, status: sub.status };
  } catch (err) {
    console.error("[SubscriptionService] Sync error:", err.message);
    return null;
  }
}

/**
 * Batch sweep for automated background checks
 */
export async function processAllSubscriptionExpiries() {
  let processed = 0;
  try {
    const activeSubs = await Subscription.find({
      plan: { $ne: "free" },
      currentPeriodEnd: { $exists: true, $ne: null },
    }).select("vendor");

    for (const sub of activeSubs) {
      await syncVendorSubscription(sub.vendor, true);
      processed++;
    }
  } catch (err) {
    console.error("[SubscriptionService] Batch process error:", err.message);
  }
  return { processed };
}
