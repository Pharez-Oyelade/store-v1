import Product from "../models/productModel.js";
import { createNotification } from "./notification.service.js";
import { roundNaira } from "../utils/money.js";

/**
 * Normalize & validate order line items.
 *
 * Options:
 * - allowCustomPricing: boolean (default true for vendor dashboard, MUST be false for public storefront)
 * - allowCustomItems: boolean (default true for vendor dashboard, MUST be false for public storefront)
 * - requireActiveProduct: boolean (default false for vendor dashboard, MUST be true for public storefront)
 * - checkStock: boolean (default true)
 */
export async function normalizeOrderItems(
  items,
  vendorId,
  {
    allowCustomPricing = true,
    allowCustomItems = true,
    requireActiveProduct = false,
    checkStock = true,
  } = {}
) {
  const normalized = [];

  if (!Array.isArray(items) || items.length === 0) {
    normalized.error = "At least one item is required";
    return normalized;
  }

  // Track cumulative requested quantity per (productId, variantLabel) across duplicate lines
  const requestedTotals = new Map();

  for (const item of items) {
    const productRef = item.product || item.productId || null;
    const quantity = Number(item.quantity);

    if (!Number.isInteger(quantity) || quantity < 1) {
      normalized.error = "Each item quantity must be a positive integer";
      return normalized;
    }

    if (!productRef) {
      if (!allowCustomItems) {
        normalized.error = "Custom items are not permitted on storefront checkout";
        return normalized;
      }

      const rawPrice = Number(item.price);
      if (
        !item.productName ||
        !item.variantLabel ||
        item.price === undefined ||
        !Number.isFinite(rawPrice) ||
        rawPrice < 0
      ) {
        normalized.error =
          "Custom order items require productName, variantLabel, non-negative price and quantity";
        return normalized;
      }

      normalized.push({
        product: null,
        productName: String(item.productName).trim(),
        variantLabel: String(item.variantLabel).trim(),
        price: roundNaira(rawPrice),
        quantity,
      });
      continue;
    }

    const query = { _id: productRef, vendor: vendorId };
    if (requireActiveProduct) {
      query.status = "active";
    }

    const product = await Product.findOne(query);
    if (!product) {
      normalized.error = requireActiveProduct
        ? "One or more products are unavailable or no longer active"
        : "One or more products were not found";
      return normalized;
    }

    const variant = product.variants.find((v) => v.label === item.variantLabel);
    if (!variant) {
      normalized.error = `${product.name} does not have variant ${item.variantLabel}`;
      return normalized;
    }

    const lineKey = `${product._id.toString()}::${variant.label}`;
    const cumulativeQty = (requestedTotals.get(lineKey) || 0) + quantity;
    requestedTotals.set(lineKey, cumulativeQty);

    const isReadyToWear =
      !product.fulfillmentType || product.fulfillmentType === "ready_to_wear";

    if (checkStock && isReadyToWear && variant.quantity < cumulativeQty) {
      normalized.error = `Insufficient stock for ${product.name} (${item.variantLabel}). Available: ${variant.quantity}, Requested: ${cumulativeQty}`;
      return normalized;
    }

    let unitPrice = roundNaira(variant.price);
    if (allowCustomPricing && item.price !== undefined) {
      const parsed = Number(item.price);
      if (!Number.isFinite(parsed) || parsed < 0) {
        normalized.error = `Invalid price for ${product.name} (${variant.label})`;
        return normalized;
      }
      unitPrice = roundNaira(parsed);
    }

    normalized.push({
      product: product._id,
      productName: product.name,
      variantLabel: variant.label,
      price: unitPrice,
      quantity,
    });
  }

  return normalized;
}

/**
 * Aggregate order items by (productId, variantLabel) so duplicate lines
 * execute as a single atomic stock delta.
 */
function aggregateOrderLines(items = []) {
  const map = new Map();
  for (const item of items) {
    if (!item.product) continue;
    const productId = item.product._id ? item.product._id.toString() : item.product.toString();
    const key = `${productId}::${item.variantLabel}`;
    const existing = map.get(key);
    if (existing) {
      existing.quantity += Number(item.quantity) || 0;
    } else {
      map.set(key, {
        productId,
        productName: item.productName || "",
        variantLabel: item.variantLabel,
        quantity: Number(item.quantity) || 0,
      });
    }
  }
  return Array.from(map.values()).filter((l) => l.quantity > 0);
}

/**
 * Atomically decrement product variant quantities when an order is confirmed/completed.
 * Uses MongoDB conditional $elemMatch + $inc to eliminate overselling races,
 * with reverse atomic $inc rollback on mid-batch failure.
 */
export async function depleteInventory(order) {
  const lines = aggregateOrderLines(order.items);
  if (lines.length === 0) return;

  const vendorId = order.vendor?._id || order.vendor;
  const applied = [];

  try {
    for (const line of lines) {
      const existingProd = await Product.findOne({
        _id: line.productId,
        vendor: vendorId,
      }).select("name fulfillmentType lowStockThreshold status variants");

      if (!existingProd) {
        throw new Error(
          `Product "${line.productName || line.productId}" no longer exists in inventory.`
        );
      }

      const isReadyToWear =
        !existingProd.fulfillmentType ||
        existingProd.fulfillmentType === "ready_to_wear";

      const matchFilter = isReadyToWear
        ? {
            _id: line.productId,
            vendor: vendorId,
            variants: {
              $elemMatch: {
                label: line.variantLabel,
                quantity: { $gte: line.quantity },
              },
            },
          }
        : {
            _id: line.productId,
            vendor: vendorId,
            "variants.label": line.variantLabel,
          };

      const updateOp = isReadyToWear
        ? {
            $inc: {
              "variants.$.quantity": -line.quantity,
              "variants.$.sold": line.quantity,
            },
          }
        : {
            $inc: {
              "variants.$.sold": line.quantity,
            },
          };

      const updated = await Product.findOneAndUpdate(matchFilter, updateOp, {
        new: true,
      });

      if (!updated) {
        const currentVariant = existingProd.variants.find(
          (v) => v.label === line.variantLabel
        );
        if (!currentVariant) {
          throw new Error(
            `Variant "${line.variantLabel}" for product "${existingProd.name}" no longer exists.`
          );
        }
        throw new Error(
          `Insufficient stock for "${existingProd.name}" (${line.variantLabel}). Available: ${currentVariant.quantity}, Requested: ${line.quantity}`
        );
      }

      applied.push({
        productId: line.productId,
        variantLabel: line.variantLabel,
        quantity: line.quantity,
        isReadyToWear,
        previousStatus: existingProd.status,
      });

      if (isReadyToWear) {
        const allSoldOut = updated.variants.every((v) => v.quantity <= 0);
        if (allSoldOut && updated.status === "active") {
          await Product.updateOne(
            { _id: updated._id, vendor: vendorId },
            { $set: { status: "sold_out" } }
          );
        }

        const updatedVariant = updated.variants.find(
          (v) => v.label === line.variantLabel
        );
        const threshold = updated.lowStockThreshold ?? 5;
        if (updatedVariant && updatedVariant.quantity <= threshold) {
          await createNotification(vendorId, {
            title: "Low Stock Alert",
            message: `Variant "${updatedVariant.label}" of product "${updated.name}" is running low on stock (${updatedVariant.quantity} left).`,
            type: "low_stock",
            actionUrl: `/dashboard/products/${updated._id}/edit`,
          });
        }
      }
    }
  } catch (err) {
    // Reverse-order atomic compensating rollback (never clobbers concurrent stock changes)
    for (let i = applied.length - 1; i >= 0; i--) {
      const rec = applied[i];
      try {
        const rollbackInc = rec.isReadyToWear
          ? {
              "variants.$.quantity": rec.quantity,
              "variants.$.sold": -rec.quantity,
            }
          : {
              "variants.$.sold": -rec.quantity,
            };

        const restored = await Product.findOneAndUpdate(
          {
            _id: rec.productId,
            vendor: vendorId,
            "variants.label": rec.variantLabel,
          },
          { $inc: rollbackInc },
          { new: true }
        );

        if (
          restored &&
          restored.status === "sold_out" &&
          restored.variants.some((v) => v.quantity > 0)
        ) {
          await Product.updateOne(
            { _id: restored._id, vendor: vendorId },
            { $set: { status: rec.previousStatus === "sold_out" ? "active" : rec.previousStatus } }
          );
        }
      } catch (rollbackErr) {
        console.error(
          `[Inventory Rollback Error] Failed to restore product ${rec.productId} (${rec.variantLabel}):`,
          rollbackErr.message
        );
      }
    }
    throw err;
  }
}

/**
 * Atomically restore product variant quantities when an order is cancelled/deleted.
 */
export async function restoreInventory(order) {
  const lines = aggregateOrderLines(order.items);
  if (lines.length === 0) return;

  const vendorId = order.vendor?._id || order.vendor;

  for (const line of lines) {
    const existing = await Product.findOne({
      _id: line.productId,
      vendor: vendorId,
    }).select("fulfillmentType status variants");

    if (!existing) continue;

    const isReadyToWear =
      !existing.fulfillmentType || existing.fulfillmentType === "ready_to_wear";

    const currentVariant = existing.variants.find(
      (v) => v.label === line.variantLabel
    );
    if (!currentVariant) continue;

    const soldDecrement = Math.min(currentVariant.sold || 0, line.quantity);
    const incOp = isReadyToWear
      ? {
          "variants.$.quantity": line.quantity,
          "variants.$.sold": -soldDecrement,
        }
      : {
          "variants.$.sold": -soldDecrement,
        };

    const updated = await Product.findOneAndUpdate(
      {
        _id: line.productId,
        vendor: vendorId,
        "variants.label": line.variantLabel,
      },
      { $inc: incOp },
      { new: true }
    );

    if (
      updated &&
      updated.status === "sold_out" &&
      updated.variants.some((v) => v.quantity > 0)
    ) {
      await Product.updateOne(
        { _id: updated._id, vendor: vendorId },
        { $set: { status: "active" } }
      );
    }
  }
}
