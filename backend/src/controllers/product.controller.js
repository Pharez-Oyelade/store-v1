import mongoose from "mongoose";
import Product from "../models/productModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { deleteImages, uploadMultipleImages } from "../services/cloudinary.service.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";

const ALLOWED_PRODUCT_SORTS = ["createdAt", "updatedAt", "name", "basePrice", "status"];

/* ── GET /api/products ──────────────────────────────────────────── */
export const getProducts = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const {
    status,
    category,
    search,
    order = "desc",
  } = req.query;

  const { page, limit, skip, sort } = parsePagination(req.query, {
    defaultPage: 1,
    defaultLimit: 20,
    maxLimit: 100,
    allowedSorts: ALLOWED_PRODUCT_SORTS,
    defaultSort: "createdAt",
  });

  const filter = { vendor: vendorId };

  if (status) filter.status = status;
  if (category) filter.category = category;
  if (search && search.trim()) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { name: { $regex: escaped, $options: "i" } },
      { description: { $regex: escaped, $options: "i" } },
    ];
  }

  const sortDir = order === "asc" ? 1 : -1;

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ [sort]: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    products,
    pagination: buildPaginationMeta(total, page, limit),
  });
});

/* ── GET /api/products/:id ──────────────────────────────────────── */
export const getProduct = asyncHandler(async (req, res) => {
  const product = await Product.findOne({
    _id: req.params.id,
    vendor: req.vendor._id, // Ownership check — vendors can only see their own products
  });

  if (!product) {
    return sendError(res, "Product not found", 404);
  }

  return sendSuccess(res, product);
});

/* ── POST /api/products ─────────────────────────────────────────── */
export const createProduct = asyncHandler(async (req, res) => {
  const {
    name,
    description,
    category,
    tags,
    hasVariants,
    variantOptions,
    variants,
    status,
    lowStockThreshold,
  } = req.body;

  // Parse and validate variants before any file uploads
  let parsedVariants = variants;
  if (typeof variants === "string") {
    try {
      parsedVariants = JSON.parse(variants);
    } catch {
      return sendError(res, "Invalid variants format", 400);
    }
  }

  let parsedVariantOptions = [];
  if (variantOptions) {
    if (typeof variantOptions === "string") {
      try {
        parsedVariantOptions = JSON.parse(variantOptions);
      } catch {
        parsedVariantOptions = [];
      }
    } else if (Array.isArray(variantOptions)) {
      parsedVariantOptions = variantOptions;
    }
  }

  // Upload files to Cloudinary with automatic cleanup on partial failure
  const images = await uploadMultipleImages(req.files || []);

  const product = await Product.create({
    vendor: req.vendor._id,
    name,
    description,
    category,
    tags:
      typeof tags === "string" ? tags.split(",").map((t) => t.trim()) : tags,
    images,
    hasVariants: hasVariants === true || hasVariants === "true",
    variantOptions: parsedVariantOptions,
    variants: parsedVariants,
    status: status || "draft",
    lowStockThreshold: lowStockThreshold ?? 5,
  });

  return sendSuccess(res, product, "Product created successfully", 201);
});

/* ── PUT /api/products/:id ──────────────────────────────────────── */
export const updateProduct = asyncHandler(async (req, res) => {
  const product = await Product.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!product) {
    return sendError(res, "Product not found", 404);
  }

  const {
    name,
    description,
    category,
    tags,
    hasVariants,
    variantOptions,
    variants,
    status,
    lowStockThreshold,
    removeImageIds, // Array of Cloudinary publicIds to remove
  } = req.body;

  // Parse and validate variants before processing any images
  let parsedVariants = undefined;
  if (variants !== undefined) {
    if (typeof variants === "string") {
      try {
        parsedVariants = JSON.parse(variants);
      } catch {
        return sendError(res, "Invalid variants format", 400);
      }
    } else {
      parsedVariants = variants;
    }
    if (!Array.isArray(parsedVariants) || parsedVariants.length === 0) {
      return sendError(res, "Variants must be a non-empty array", 400);
    }
  }

  let parsedVariantOptions = undefined;
  if (variantOptions !== undefined) {
    if (typeof variantOptions === "string") {
      try {
        parsedVariantOptions = JSON.parse(variantOptions);
      } catch {
        parsedVariantOptions = [];
      }
    } else if (Array.isArray(variantOptions)) {
      parsedVariantOptions = variantOptions;
    }
  }

  // Process new uploaded images with automatic cleanup on partial failure
  const newImages = await uploadMultipleImages(req.files || []);

  // Remove specific images ONLY if they belong to THIS product (prevents cross-tenant Cloudinary IDOR)
  if (removeImageIds) {
    const requestedIds = Array.isArray(removeImageIds)
      ? removeImageIds
      : [removeImageIds];
    const ownedPublicIds = new Set(product.images.map((img) => img.publicId));
    const safeIdsToRemove = requestedIds.filter((id) => ownedPublicIds.has(id));
    if (safeIdsToRemove.length > 0) {
      await deleteImages(safeIdsToRemove);
      product.images = product.images.filter(
        (img) => !safeIdsToRemove.includes(img.publicId),
      );
    }
  }

  // Append new images (respecting max 5 and cleaning up any excess uploaded assets)
  if (newImages.length > 0) {
    const combined = [...product.images, ...newImages];
    const kept = combined.slice(0, 5);
    const excess = combined.slice(5);
    if (excess.length > 0) {
      await deleteImages(excess.map((img) => img.publicId)).catch(() => {});
    }
    product.images = kept;
  }

  // Update scalar fields
  if (name !== undefined) product.name = name;
  if (description !== undefined) product.description = description;
  if (category !== undefined) product.category = category;
  if (hasVariants !== undefined) {
    product.hasVariants = hasVariants === true || hasVariants === "true";
  }
  if (parsedVariantOptions !== undefined) {
    product.variantOptions = parsedVariantOptions;
  }
  if (tags !== undefined) {
    product.tags =
      typeof tags === "string" ? tags.split(",").map((t) => t.trim()) : tags;
  }
  if (parsedVariants !== undefined) {
    // Preserve historical variant.sold counts by matching on _id or label
    const prevById = new Map(
      (product.variants || []).map((v) => [v._id?.toString(), v])
    );
    const prevByLabel = new Map(
      (product.variants || []).map((v) => [v.label, v])
    );
    product.variants = parsedVariants.map((incoming) => {
      const prev =
        (incoming._id && prevById.get(String(incoming._id))) ||
        prevByLabel.get(incoming.label);
      return {
        ...incoming,
        sold:
          typeof incoming.sold === "number" && incoming.sold > 0
            ? incoming.sold
            : prev?.sold || 0,
      };
    });
  }
  if (status !== undefined) product.status = status;
  if (lowStockThreshold !== undefined)
    product.lowStockThreshold = lowStockThreshold;

  await product.save();

  return sendSuccess(res, product, "Product updated successfully");
});

/* ── DELETE /api/products/:id ───────────────────────────────────── */
export const deleteProduct = asyncHandler(async (req, res) => {
  const product = await Product.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!product) {
    return sendError(res, "Product not found", 404);
  }

  // Clean up all Cloudinary images
  await deleteImages(product.images.map((img) => img.publicId));

  await product.deleteOne();

  return sendSuccess(res, null, "Product deleted successfully");
});

/* ── POST /api/products/bulk ────────────────────────────────────── */
export const bulkAction = asyncHandler(async (req, res) => {
  const { action, productIds } = req.body;
  const vendorId = req.vendor._id;

  if (!action || !Array.isArray(productIds) || productIds.length === 0) {
    return sendError(res, "action and productIds[] are required", 400);
  }

  if (productIds.length > 100) {
    return sendError(res, "Bulk actions are limited to 100 products at a time", 400);
  }

  const validIds = productIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (validIds.length === 0) {
    return sendError(res, "No valid product IDs provided", 400);
  }

  const validActions = ["archive", "activate", "delete"];
  if (!validActions.includes(action)) {
    return sendError(
      res,
      `Invalid action. Must be one of: ${validActions.join(", ")}`,
      400,
    );
  }

  const filter = { _id: { $in: validIds }, vendor: vendorId };

  if (action === "delete") {
    const products = await Product.find(filter).select("images");
    const allPublicIds = products.flatMap((p) =>
      p.images.map((img) => img.publicId),
    );
    await deleteImages(allPublicIds);
    await Product.deleteMany(filter);
    return sendSuccess(res, null, `${products.length} products deleted`);
  }

  const statusMap = { archive: "archived", activate: "active" };
  const result = await Product.updateMany(filter, {
    status: statusMap[action],
  });

  return sendSuccess(
    res,
    { modified: result.modifiedCount },
    `Products ${action}d successfully`,
  );
});
