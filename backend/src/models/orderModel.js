import mongoose from "mongoose";
import { roundNaira } from "../utils/money.js";

const orderSchema = new mongoose.Schema(
  {
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      required: [true, "Vendor is required"],
    },

    /*
     * Optional reference to a Customer document.
     * Walk-in or anonymous orders may not have a customer record.
     * When a customer is found (or created) during order creation,
     * this field is populated.
     */
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },

    /*
     * customerSnapshot is a denormalized copy of the customer's
     * name and phone at the time of order.
     * This ensures the order history is accurate even if the
     * customer record is later updated or deleted.
     */
    customerSnapshot: {
      name: {
        type: String,
        required: [true, "Customer name is required"],
        trim: true,
      },
      phone: {
        type: String,
        required: [true, "Customer phone is required"],
        trim: true,
      },
      email: { type: String, default: "" },
    },

    deliveryAddress: {
      street: { type: String, default: "" },
      city: { type: String, default: "" },
      state: { type: String, default: "" },
    },

    deliveryFee: {
      type: Number,
      default: 0,
      min: 0,
    },

    /*
     * Each item stores both a product reference and a snapshot of
     * the product name + variant + price at order time.
     * This preserves historical accuracy even if the product is edited later.
     */
    items: {
      type: [
        {
          product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Product",
            default: null,
          },
          productName: {
            type: String,
            required: [true, "Product name is required"],
          },
          variantLabel: {
            type: String,
            required: [true, "Variant label is required"],
          },
          price: {
            type: Number,
            required: [true, "Item price is required"],
            min: 0,
          },
          quantity: {
            type: Number,
            required: [true, "Quantity is required"],
            min: [1, "Quantity must be at least 1"],
          },
        },
      ],
      validate: {
        validator: (v) => v.length >= 1,
        message: "An order must have at least one item",
      },
    },

    totalAmount: {
      type: Number,
      required: [true, "Total amount is required"],
      min: 0,
    },

    depositPaid: {
      type: Number,
      default: 0,
      min: 0,
    },

    /*
     * balanceOwed is auto-computed in the pre-save hook:
     *   balanceOwed = totalAmount - depositPaid
     * Negative values are clamped to 0 (overpayment edge case).
     */
    balanceOwed: {
      type: Number,
      default: 0,
      min: 0,
    },

    status: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "ready",
        "dispatched",
        "completed",
        "cancelled",
      ],
      default: "pending",
    },

    /*
     * Tracks whether inventory has been deducted for this order.
     * Set to true when stock is depleted (on confirmed/completed),
     * reset to false when stock is restored (on cancelled).
     * Prevents double-deduction if the order moves through
     * confirmed → ready → dispatched → completed.
     */
    stockDepleted: {
      type: Boolean,
      default: false,
    },

    source: {
      type: String,
      enum: ["dm", "call", "walk_in", "storefront", "whatsapp"],
      default: "dm",
    },

    notes: {
      type: String,
      maxlength: [500, "Notes cannot exceed 500 characters"],
      default: "",
    },

    paymentMethod: {
      type: String,
      enum: ["whatsapp", "paystack", "bank_transfer", "cash"],
      default: "whatsapp",
    },

    paymentReference: {
      type: String,
      default: "",
    },

    discount: {
      code: { type: String, default: "" },
      amount: { type: Number, default: 0, min: 0 },
      percentage: { type: Number, default: 0, min: 0 },
    },

    /* Tracks whether a WhatsApp confirmation has been sent to the customer */
    whatsappSent: {
      type: Boolean,
      default: false,
    },

    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);

/* ── Indexes ────────────────────────────────────────────────────── */
// List all orders for a vendor, filtered by status
orderSchema.index({ vendor: 1, status: 1 });
// Sort orders by newest first (most used query pattern)
orderSchema.index({ vendor: 1, createdAt: -1 });
// Completed orders collection date index
orderSchema.index({ vendor: 1, completedAt: -1 });
// Debt summary query: vendor + status filter + balanceOwed aggregation
orderSchema.index({ vendor: 1, balanceOwed: 1, status: 1 });
// Platform-wide GMV aggregation and status breakdown index
orderSchema.index({ status: 1, totalAmount: 1 });
orderSchema.index({ vendor: 1, customer: 1, createdAt: -1 });
orderSchema.index({ vendor: 1, "customerSnapshot.phone": 1 });

/* ── Pre-save: compute balanceOwed ──────────────────────────────── */
orderSchema.pre("save", function () {
  this.totalAmount = roundNaira(this.totalAmount);
  this.depositPaid = roundNaira(this.depositPaid);
  this.balanceOwed = roundNaira(Math.max(0, this.totalAmount - this.depositPaid));
});

const Order = mongoose.model("Order", orderSchema);

export default Order;
