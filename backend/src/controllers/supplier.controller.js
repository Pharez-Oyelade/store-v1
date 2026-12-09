import Supplier from "../models/supplierModel.js";
import CustomRequest from "../models/customRequestModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";

const ALLOWED_SUPPLIER_SORTS = ["updatedAt", "createdAt", "name", "outstandingBalance", "totalPurchaseAmount"];

async function verifyPurchaseRelations(vendorId, purchases) {
  if (!Array.isArray(purchases) || purchases.length === 0) return null;
  const reqIds = [
    ...new Set(
      purchases.map((p) => p?.customRequest).filter(Boolean).map(String)
    ),
  ];
  if (reqIds.length === 0) return null;
  const ownedCount = await CustomRequest.countDocuments({
    _id: { $in: reqIds },
    vendor: vendorId,
  });
  if (ownedCount !== reqIds.length) {
    return "One or more linked bespoke requests do not belong to your workspace";
  }
  return null;
}

function normalizeList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function pickSupplierFields(body) {
  return {
    name: body.name,
    category: body.category,
    contactName: body.contactName,
    phone: body.phone,
    email: body.email,
    instagram: body.instagram,
    whatsapp: body.whatsapp,
    location: body.location,
    notes: body.notes,
    status: body.status,
    lastPurchaseAmount:
      body.lastPurchaseAmount !== undefined ? Number(body.lastPurchaseAmount) : undefined,
    outstandingBalance:
      body.outstandingBalance !== undefined ? Number(body.outstandingBalance) : undefined,
    lastPurchaseDate: body.lastPurchaseDate ? new Date(body.lastPurchaseDate) : undefined,
    purchases: body.purchases,
  };
}

export const getSuppliers = asyncHandler(async (req, res) => {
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
    allowedSorts: ALLOWED_SUPPLIER_SORTS,
    defaultSort: "updatedAt",
  });

  const filter = { vendor: req.vendor._id };
  if (status) filter.status = status;
  if (category) filter.category = category;
  if (search && search.trim()) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { name: { $regex: escaped, $options: "i" } },
      { contactName: { $regex: escaped, $options: "i" } },
      { materials: { $regex: escaped, $options: "i" } },
    ];
  }

  const sortDir = order === "asc" ? 1 : -1;

  const [suppliers, total] = await Promise.all([
    Supplier.find(filter)
      .sort({ [sort]: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    Supplier.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    suppliers,
    pagination: buildPaginationMeta(total, page, limit),
  });
});

export const getSupplier = asyncHandler(async (req, res) => {
  const supplier = await Supplier.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!supplier) return sendError(res, "Supplier not found", 404);
  return sendSuccess(res, supplier);
});

export const createSupplier = asyncHandler(async (req, res) => {
  const relErr = await verifyPurchaseRelations(req.vendor._id, req.body.purchases);
  if (relErr) return sendError(res, relErr, 400);

  const supplier = await Supplier.create({
    vendor: req.vendor._id,
    ...pickSupplierFields(req.body),
    materials: normalizeList(req.body.materials),
  });

  return sendSuccess(res, supplier, "Supplier created successfully", 201);
});

export const updateSupplier = asyncHandler(async (req, res) => {
  const supplier = await Supplier.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!supplier) return sendError(res, "Supplier not found", 404);

  const relErr = await verifyPurchaseRelations(req.vendor._id, req.body.purchases);
  if (relErr) return sendError(res, relErr, 400);

  const fields = pickSupplierFields(req.body);
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined) supplier[key] = value;
  });

  if (req.body.materials !== undefined) {
    supplier.materials = normalizeList(req.body.materials);
  }

  await supplier.save();
  return sendSuccess(res, supplier, "Supplier updated successfully");
});

export const deleteSupplier = asyncHandler(async (req, res) => {
  const supplier = await Supplier.findOneAndDelete({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!supplier) return sendError(res, "Supplier not found", 404);
  return sendSuccess(res, null, "Supplier deleted successfully");
});

export const getSupplierSummary = asyncHandler(async (req, res) => {
  const [summary] = await Supplier.aggregate([
    { $match: { vendor: req.vendor._id } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        preferred: {
          $sum: { $cond: [{ $eq: ["$status", "preferred"] }, 1, 0] },
        },
        outstandingBalance: { $sum: "$outstandingBalance" },
        totalPurchaseAmount: { $sum: "$totalPurchaseAmount" },
        pendingDeliveries: {
          $sum: {
            $size: {
              $filter: {
                input: { $ifNull: ["$purchases", []] },
                as: "purchase",
                cond: { $eq: ["$$purchase.status", "ordered"] },
              },
            },
          },
        },
      },
    },
  ]);

  return sendSuccess(res, {
    total: summary?.total ?? 0,
    preferred: summary?.preferred ?? 0,
    outstandingBalance: summary?.outstandingBalance ?? 0,
    totalPurchaseAmount: summary?.totalPurchaseAmount ?? 0,
    pendingDeliveries: summary?.pendingDeliveries ?? 0,
  });
});
