import PaymentTransaction from "../models/paymentTransactionModel.js";
import Invoice from "../models/invoiceModel.js";
import Order from "../models/orderModel.js";
import CustomRequest from "../models/customRequestModel.js";
import Vendor from "../models/vendorModel.js";
import { createNotification } from "./notification.service.js";
import { depleteInventory } from "./inventory.service.js";
import {
  sendOnlinePaymentConfirmationEmail,
  sendStorePaymentNotificationEmail,
} from "./email.service.js";
import { fromKobo, roundNaira, toKobo } from "../utils/money.js";
import { getPrimaryFrontendUrl } from "../utils/html.js";

const ALLOWED_INVOICE_CHANNELS = new Set([
  "card",
  "bank_transfer",
  "ussd",
  "qr",
  "cash",
  "manual_transfer",
  "other",
]);

/**
 * Normalize Paystack channel strings (e.g. "bank", "dedicated_nuban", "mobile_money", "apple_pay")
 * into the allowed Invoice paymentHistory enum so Mongoose never rejects valid webhooks.
 */
export function normalizePaystackChannel(channel) {
  if (!channel || typeof channel !== "string") return "card";
  const c = channel.toLowerCase().trim();
  if (ALLOWED_INVOICE_CHANNELS.has(c)) return c;
  if (c === "bank" || c === "dedicated_nuban" || c === "eft") {
    return "bank_transfer";
  }
  if (c === "apple_pay" || c === "google_pay") return "card";
  return "other";
}

/**
 * Atomically claim a payment reference in the global PaymentTransaction ledger.
 * Returns { claimed: true, record } or { claimed: false, alreadyProcessed: true } on duplicate.
 */
export async function claimPaymentReference({
  reference,
  kind,
  vendorId,
  entityId = null,
  plan = "",
  amountKobo,
  currency = "NGN",
  channel = "card",
}) {
  if (!reference || typeof reference !== "string") {
    const err = new Error("Transaction reference is required");
    err.statusCode = 400;
    throw err;
  }

  const normalizedCurrency = String(currency || "NGN").toUpperCase();
  if (normalizedCurrency !== "NGN") {
    const err = new Error(`Unsupported payment currency: ${normalizedCurrency}`);
    err.statusCode = 400;
    throw err;
  }

  try {
    const record = await PaymentTransaction.create({
      reference: reference.trim(),
      kind,
      vendor: vendorId,
      entityId,
      plan,
      amountKobo: Math.round(Number(amountKobo) || 0),
      currency: normalizedCurrency,
      channel: normalizePaystackChannel(channel),
      status: "processing",
      processedAt: new Date(),
    });
    return { claimed: true, record };
  } catch (err) {
    if (err?.code === 11000) {
      const existing = await PaymentTransaction.findOne({
        reference: reference.trim(),
      }).lean();
      return { claimed: false, alreadyProcessed: true, existing };
    }
    throw err;
  }
}

export async function markPaymentClaimSucceeded(reference) {
  await PaymentTransaction.updateOne(
    { reference: String(reference).trim() },
    { $set: { status: "succeeded", processedAt: new Date() } }
  );
}

export async function releasePaymentClaim(reference) {
  await PaymentTransaction.deleteOne({
    reference: String(reference).trim(),
    status: "processing",
  });
}

/**
 * Atomically credit an Invoice payment (shared across Paystack webhook, Paystack verify,
 * manual recording, and manual proof approval).
 */
export async function creditInvoicePayment({
  invoiceId,
  reference,
  amountNaira,
  channel = "card",
  paidAt = new Date(),
  verifiedBy = "paystack",
  notes = "",
  useGlobalLedger = true,
  sendNotifications = true,
  expectedVendorId = null,
}) {
  const payAmount = roundNaira(amountNaira);
  if (!Number.isFinite(payAmount) || payAmount <= 0) {
    const err = new Error("Payment amount must be greater than zero");
    err.statusCode = 400;
    throw err;
  }

  const invoiceQuery = { _id: invoiceId };
  if (expectedVendorId) invoiceQuery.vendor = expectedVendorId;

  const existingInvoice = await Invoice.findOne(invoiceQuery);
  if (!existingInvoice) {
    const err = new Error("Invoice not found");
    err.statusCode = 404;
    throw err;
  }

  if (existingInvoice.status === "cancelled") {
    const err = new Error("Cannot record payment on a cancelled invoice");
    err.statusCode = 400;
    throw err;
  }

  // Prevent duplicate credit for same reference on this invoice
  if (existingInvoice.paymentHistory?.some((p) => p.reference === reference)) {
    return { invoice: existingInvoice, alreadyProcessed: true };
  }

  // Block overpayment on manual recordings (allow small rounding tolerance on online Paystack)
  if (verifiedBy !== "paystack") {
    const currentBalance = roundNaira(
      Math.max(0, existingInvoice.totalAmount - existingInvoice.totalPaid)
    );
    if (currentBalance <= 0) {
      const err = new Error("Invoice is already fully paid");
      err.statusCode = 400;
      throw err;
    }
    if (payAmount > roundNaira(currentBalance + 0.01)) {
      const err = new Error(
        `Payment amount (₦${payAmount.toLocaleString()}) exceeds remaining balance (₦${currentBalance.toLocaleString()})`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  const safeChannel = normalizePaystackChannel(channel);
  let claimed = false;

  if (useGlobalLedger) {
    const claimResult = await claimPaymentReference({
      reference,
      kind: "invoice",
      vendorId: existingInvoice.vendor,
      entityId: existingInvoice._id,
      amountKobo: toKobo(payAmount),
      currency: "NGN",
      channel: safeChannel,
    });

    if (!claimResult.claimed) {
      if (
        claimResult.existing &&
        claimResult.existing.entityId?.toString() === existingInvoice._id.toString()
      ) {
        const refreshed = await Invoice.findById(existingInvoice._id);
        return { invoice: refreshed || existingInvoice, alreadyProcessed: true };
      }
      const err = new Error(
        "This payment reference has already been used on another transaction"
      );
      err.statusCode = 409;
      throw err;
    }
    claimed = true;
  }

  try {
    const paymentEntry = {
      reference,
      amount: payAmount,
      channel: safeChannel,
      paidAt: paidAt instanceof Date ? paidAt : new Date(paidAt),
      verifiedBy,
      status: "success",
      notes,
    };

    const newTotalPaid = roundNaira(existingInvoice.totalPaid + payAmount);
    const newBalanceDue = roundNaira(
      Math.max(0, existingInvoice.totalAmount - newTotalPaid)
    );
    const newStatus =
      newBalanceDue <= 0 && existingInvoice.totalAmount > 0
        ? "paid"
        : newTotalPaid > 0
        ? "partially_paid"
        : existingInvoice.status;

    // Atomic conditional update prevents concurrent double-credit
    const updatedInvoice = await Invoice.findOneAndUpdate(
      {
        _id: existingInvoice._id,
        status: { $ne: "cancelled" },
        "paymentHistory.reference": { $ne: reference },
      },
      {
        $push: { paymentHistory: paymentEntry },
        $set: {
          totalPaid: newTotalPaid,
          balanceDue: newBalanceDue,
          status: newStatus,
        },
      },
      { new: true }
    );

    if (!updatedInvoice) {
      if (claimed) await releasePaymentClaim(reference);
      const latest = await Invoice.findById(existingInvoice._id);
      return { invoice: latest || existingInvoice, alreadyProcessed: true };
    }

    // Sync linked Order (atomic deposit increment; inventory depletion isolated so payment isn't lost)
    if (updatedInvoice.order) {
      const order = await Order.findById(updatedInvoice.order);
      if (order) {
        order.depositPaid = roundNaira(order.depositPaid + payAmount);
        const remainingBalance = roundNaira(order.totalAmount - order.depositPaid);
        if (remainingBalance <= 0 && order.status === "pending") {
          order.status = "confirmed";
          if (!order.stockDepleted) {
            try {
              await depleteInventory(order);
              order.stockDepleted = true;
            } catch (invErr) {
              console.error(
                `[Invoice->Order Stock Depletion Warning] Order ${order._id}:`,
                invErr.message
              );
            }
          }
        }
        await order.save();
      }
    } else if (updatedInvoice.customRequest) {
      const demand = await CustomRequest.findById(updatedInvoice.customRequest);
      if (demand) {
        demand.depositPaid = roundNaira(demand.depositPaid + payAmount);
        const targetPrice =
          demand.agreedPrice > 0 ? demand.agreedPrice : demand.estimatedPrice;
        const remainingBalance = roundNaira(targetPrice - demand.depositPaid);
        if (remainingBalance <= 0 && targetPrice > 0 && demand.status === "quoted") {
          demand.status = "confirmed";
        }
        await demand.save();
      }
    }

    if (claimed) {
      await markPaymentClaimSucceeded(reference);
    }

    if (sendNotifications) {
      const vendorId = updatedInvoice.vendor._id || updatedInvoice.vendor;
      try {
        await createNotification(vendorId, {
          title: "Invoice Payment Received",
          message: `Payment of ₦${payAmount.toLocaleString("en-NG")} received for Invoice #${updatedInvoice.invoiceNumber}.`,
          type: "payment",
          actionUrl: `/dashboard/invoices/${updatedInvoice._id}`,
        });
      } catch (notifErr) {
        console.error("[Payment Notification Error]", notifErr.message);
      }

      try {
        const vendor = await Vendor.findById(vendorId);
        const frontendUrl = getPrimaryFrontendUrl();
        const customerEmail = updatedInvoice.customerSnapshot?.email;
        const viewUrl = `${frontendUrl}/i/${updatedInvoice.accessToken}`;

        if (customerEmail) {
          await sendOnlinePaymentConfirmationEmail(customerEmail, {
            customerName: updatedInvoice.customerSnapshot?.name || "Customer",
            invoiceNumber: updatedInvoice.invoiceNumber,
            amountPaid: payAmount,
            balanceRemaining: updatedInvoice.balanceDue,
            storeName: vendor?.businessName || "Vendra Store",
            viewUrl,
          });
        }

        if (verifiedBy === "paystack" && vendor?.email) {
          await sendStorePaymentNotificationEmail(vendor.email, {
            vendorName: vendor.businessName || "Merchant",
            invoiceNumber: updatedInvoice.invoiceNumber,
            customerName: updatedInvoice.customerSnapshot?.name || "Customer",
            amountPaid: payAmount,
            balanceRemaining: updatedInvoice.balanceDue,
            channel: safeChannel,
            viewUrl: `${frontendUrl}/dashboard/invoices/${updatedInvoice._id}`,
          });
        }
      } catch (emailErr) {
        console.error("[Payment Receipt Email Error]", emailErr.message);
      }
    }

    return { invoice: updatedInvoice, alreadyProcessed: false };
  } catch (err) {
    if (claimed) {
      await releasePaymentClaim(reference);
    }
    throw err;
  }
}

export { fromKobo, roundNaira, toKobo };
