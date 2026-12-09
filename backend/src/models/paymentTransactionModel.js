import mongoose from "mongoose";

/**
 * Global immutable payment ledger enforcing exactly-once Paystack/payment reference
 * processing across Storefront Orders, Invoices, and SaaS Subscriptions.
 */
const paymentTransactionSchema = new mongoose.Schema(
  {
    reference: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    kind: {
      type: String,
      enum: ["storefront_order", "invoice", "subscription"],
      required: true,
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
      index: true,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    plan: {
      type: String,
      default: "",
    },
    amountKobo: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: "NGN",
      uppercase: true,
    },
    channel: {
      type: String,
      default: "card",
    },
    status: {
      type: String,
      enum: ["processing", "succeeded", "failed"],
      default: "processing",
    },
    processedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

paymentTransactionSchema.index({ vendor: 1, kind: 1, createdAt: -1 });

const PaymentTransaction = mongoose.model(
  "PaymentTransaction",
  paymentTransactionSchema
);

export default PaymentTransaction;
