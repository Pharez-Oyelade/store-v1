import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Product from "../src/models/productModel.js";
import PaymentTransaction from "../src/models/paymentTransactionModel.js";
import AuditLog from "../src/models/auditLogModel.js";
import { normalizePaystackChannel } from "../src/services/paymentLedger.service.js";
import { normalizeOrderItems, depleteInventory } from "../src/services/inventory.service.js";

test("normalizePaystackChannel maps Paystack channels to schema enum values", () => {
  assert.equal(normalizePaystackChannel("card"), "card");
  assert.equal(normalizePaystackChannel("dedicated_nuban"), "bank_transfer");
  assert.equal(normalizePaystackChannel("bank_transfer"), "bank_transfer");
  assert.equal(normalizePaystackChannel("apple_pay"), "card");
  assert.equal(normalizePaystackChannel("mobile_money"), "other");
  assert.equal(normalizePaystackChannel("ussd"), "ussd");
  assert.equal(normalizePaystackChannel(undefined), "card");
});

test("PaymentTransaction schema defines unique reference index", () => {
  const indexes = PaymentTransaction.schema.indexes();
  const hasUniqueRef =
    PaymentTransaction.schema.path("reference")?.options?.unique === true ||
    indexes.some(([fields, opts]) => fields.reference === 1 && opts?.unique);
  assert.equal(hasUniqueRef, true);
});

test("AuditLog schema accepts vendor_email_sent and segment_email_broadcast actions", async () => {
  const enumValues = AuditLog.schema.path("action")?.enumValues || [];
  assert.ok(enumValues.includes("vendor_email_sent"));
  assert.ok(enumValues.includes("segment_email_broadcast"));
  const doc = new AuditLog({
    adminId: new mongoose.Types.ObjectId(),
    adminName: "Super Admin",
    action: "vendor_email_sent",
    targetType: "vendor",
  });
  await assert.doesNotReject(() => doc.validate());
});

test("normalizeOrderItems enforces authoritative catalog pricing on storefront orders", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();

  const origFindOne = Product.findOne;
  Product.findOne = async () => ({
    _id: productId,
    vendor: vendorId,
    name: "Silk Kaftan",
    status: "active",
    fulfillmentType: "ready_to_wear",
    basePrice: 45000,
    variants: [{ label: "L / Navy", price: 50000, quantity: 4 }],
  });

  try {
    // Client attempts to tamper price down to ₦1 on storefront
    const normalized = await normalizeOrderItems(
      [{ productId: productId.toString(), variantLabel: "L / Navy", quantity: 2, price: 1 }],
      vendorId,
      { allowCustomPricing: false, allowCustomItems: false, requireActiveProduct: true }
    );
    assert.equal(normalized.error, undefined);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].price, 50000, "Must use server catalog price, not tampered client price");
    assert.equal(normalized[0].variantLabel, "L / Navy");
  } finally {
    Product.findOne = origFindOne;
  }
});

test("depleteInventory rolls back previously decremented items if a later item lacks stock", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const prodA = new mongoose.Types.ObjectId();
  const prodB = new mongoose.Types.ObjectId();

  const calls = [];
  const origFindOne = Product.findOne;
  const origFindOneAndUpdate = Product.findOneAndUpdate;
  const origUpdateOne = Product.updateOne;

  Product.findOne = (filter) => ({
    select: async () => {
      if (String(filter._id) === String(prodA)) {
        return {
          _id: prodA,
          name: "Item A",
          status: "active",
          fulfillmentType: "ready_to_wear",
          lowStockThreshold: 1,
          variants: [{ label: "M", quantity: 10 }],
        };
      }
      return {
        _id: prodB,
        name: "Item B",
        status: "active",
        fulfillmentType: "ready_to_wear",
        lowStockThreshold: 1,
        variants: [{ label: "L", quantity: 2 }],
      };
    },
  });

  let attemptCount = 0;
  Product.findOneAndUpdate = async (filter, update) => {
    attemptCount += 1;
    calls.push({ op: "findOneAndUpdate", filter, update });
    if (attemptCount === 1) {
      // First item atomic decrement succeeds (above threshold so no DB notification needed)
      return {
        _id: prodA,
        name: "Item A",
        status: "active",
        lowStockThreshold: 1,
        variants: [{ label: "M", quantity: 8 }],
      };
    }
    if (attemptCount === 2) {
      // Second item fails atomic $elemMatch stock check
      return null;
    }
    // Rollback call on prodA
    return {
      _id: prodA,
      name: "Item A",
      status: "active",
      variants: [{ label: "M", quantity: 10 }],
    };
  };

  Product.updateOne = async (filter, update) => {
    calls.push({ op: "updateOne", filter, update });
    return { modifiedCount: 1 };
  };

  try {
    await assert.rejects(
      () =>
        depleteInventory({
          vendor: vendorId,
          items: [
            { product: prodA, productName: "Item A", variantLabel: "M", quantity: 2, price: 10000 },
            { product: prodB, productName: "Item B", variantLabel: "L", quantity: 5, price: 15000 },
          ],
        }),
      /Insufficient stock/i
    );

    // Verify rollback called findOneAndUpdate with +2 on prodA and -2 on sold
    const rollbackCall = calls.find(
      (c) =>
        c.op === "findOneAndUpdate" &&
        String(c.filter._id) === String(prodA) &&
        c.update?.$inc?.["variants.$.quantity"] === 2
    );
    assert.ok(rollbackCall, "Expected reverse atomic $inc rollback for prodA");
    assert.equal(rollbackCall.update.$inc["variants.$.sold"], -2);
  } finally {
    Product.findOne = origFindOne;
    Product.findOneAndUpdate = origFindOneAndUpdate;
    Product.updateOne = origUpdateOne;
  }
});
