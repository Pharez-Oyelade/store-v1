import CustomRequest from "../models/customRequestModel.js";
import Customer from "../models/customerModel.js";
import Supplier from "../models/supplierModel.js";
import TeamMember from "../models/teamMemberModel.js";
import Invoice from "../models/invoiceModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { deleteImages, uploadMultipleImages } from "../services/cloudinary.service.js";
import { buildCustomRequestWhatsAppLink } from "../services/whatsapp.service.js";
import { createNotification } from "../services/notification.service.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";

const ALLOWED_REQUEST_SORTS = ["createdAt", "updatedAt", "deadline", "agreedPrice", "estimatedPrice", "status"];

/* ── Helper: Verify vendor-owned assignedTailor & materials[].supplier ── */
async function validateCustomRequestRelations(vendorId, { assignedTailor, materials }) {
  if (assignedTailor && assignedTailor !== "unassigned") {
    const ownedTailor = await TeamMember.exists({ _id: assignedTailor, vendor: vendorId });
    if (!ownedTailor) {
      return "Assigned team member does not belong to your workspace";
    }
  }

  if (Array.isArray(materials) && materials.length > 0) {
    const supplierIds = materials
      .map((m) => (m?.supplier && typeof m.supplier === "object" ? m.supplier._id : m?.supplier))
      .filter(Boolean)
      .map(String);

    if (supplierIds.length > 0) {
      const uniqueIds = [...new Set(supplierIds)];
      const ownedCount = await Supplier.countDocuments({
        _id: { $in: uniqueIds },
        vendor: vendorId,
      });
      if (ownedCount !== uniqueIds.length) {
        return "One or more selected suppliers do not belong to your workspace";
      }
    }
  }

  return null;
}

/* ── Helper: Normalize measurements object/map safely ───────────── */
function normalizeMeasurements(raw) {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null ? normalizeMeasurements(parsed) : {};
    } catch {
      return {};
    }
  }
  if (raw instanceof Map) {
    return Object.fromEntries(raw);
  }
  if (typeof raw === "object") {
    if (typeof raw.toJSON === "function") {
      return normalizeMeasurements(raw.toJSON());
    }
    const clean = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!k.startsWith("$") && !k.startsWith("_") && typeof v !== "object" && typeof v !== "function") {
        clean[k] = String(v);
      }
    }
    return clean;
  }
  return {};
}

/* ── Helper: Sync bespoke materials to chosen suppliers by stable material._id ── */
async function syncSupplierMaterials(customRequest) {
  const vendorId = customRequest.vendor;
  const reqIdStr = customRequest._id.toString();
  const materials = Array.isArray(customRequest.materials) ? customRequest.materials : [];

  // Map supplierId -> active material keys for this customRequest
  const activeBySupplier = new Map();

  for (let idx = 0; idx < materials.length; idx++) {
    const mat = materials[idx];
    const supplierId = mat.supplier
      ? (typeof mat.supplier === "object" ? mat.supplier._id : mat.supplier)?.toString()
      : null;

    if (!supplierId) continue;

    const matKey = mat._id ? mat._id.toString() : `idx_${idx}`;
    if (!activeBySupplier.has(supplierId)) activeBySupplier.set(supplierId, new Set());
    activeBySupplier.get(supplierId).add(matKey);

    const supplier = await Supplier.findOne({ _id: supplierId, vendor: vendorId });
    if (!supplier) continue;

    const purchase = supplier.purchases.find(
      (p) =>
        p.customRequest &&
        p.customRequest.toString() === reqIdStr &&
        ((p.materialId && p.materialId === matKey) ||
          (!p.materialId && p.materialIndex === idx))
    );

    const cost = Number(mat.estimatedCost) || 0;
    const isAcquired = Boolean(mat.acquired);
    const desc = `Bespoke: ${customRequest.title} (${mat.name}${mat.quantity ? " - " + mat.quantity : ""})`;

    if (purchase) {
      purchase.materialId = matKey;
      purchase.materialIndex = idx;
      purchase.description = desc;
      purchase.amount = cost;
      purchase.paidAmount = isAcquired ? cost : 0;
      purchase.status = isAcquired ? "delivered" : "ordered";
    } else {
      supplier.purchases.push({
        description: desc,
        amount: cost,
        paidAmount: isAcquired ? cost : 0,
        status: isAcquired ? "delivered" : "ordered",
        date: customRequest.createdAt || new Date(),
        customRequest: customRequest._id,
        materialId: matKey,
        materialIndex: idx,
      });
    }

    await supplier.save();
  }

  // Clean up orphaned purchases on suppliers that previously held materials for this request
  const linkedSuppliers = await Supplier.find({
    vendor: vendorId,
    "purchases.customRequest": customRequest._id,
  });

  for (const supplier of linkedSuppliers) {
    const allowedKeys = activeBySupplier.get(supplier._id.toString()) || new Set();
    const beforeLen = supplier.purchases.length;
    supplier.purchases = supplier.purchases.filter((p) => {
      if (!p.customRequest || p.customRequest.toString() !== reqIdStr) return true;
      const key = p.materialId || `idx_${p.materialIndex}`;
      return allowedKeys.has(key);
    });
    if (supplier.purchases.length !== beforeLen) {
      await supplier.save();
    }
  }
}

/* ── GET /api/custom-requests ───────────────────────────────────── */
export const getCustomRequests = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const {
    status,
    search,
    category,
    order = "desc",
  } = req.query;

  const { page, limit, skip, sort } = parsePagination(req.query, {
    defaultPage: 1,
    defaultLimit: 20,
    maxLimit: 100,
    allowedSorts: ALLOWED_REQUEST_SORTS,
    defaultSort: "createdAt",
  });

  const filter = { vendor: vendorId };

  if (status && status !== "all") filter.status = status;
  if (category) filter.category = category;

  if (search && search.trim()) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { title: { $regex: escaped, $options: "i" } },
      { "customerSnapshot.name": { $regex: escaped, $options: "i" } },
      { "customerSnapshot.phone": { $regex: escaped, $options: "i" } },
    ];
  }

  const sortDir = order === "asc" ? 1 : -1;

  const [requestsRaw, total] = await Promise.all([
    CustomRequest.find(filter)
      .populate("materials.supplier", "name phone category")
      .populate("assignedTailor", "name email phone role")
      .sort({ [sort]: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    CustomRequest.countDocuments(filter),
  ]);

  const requests = requestsRaw.map((reqObj) => {
    let whatsappLinks = { quote: "", confirmed: "", fitting: "", completed: "" };
    try {
      whatsappLinks = {
        quote: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "quote"),
        confirmed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "confirmed"),
        fitting: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "fitting"),
        completed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "completed"),
      };
    } catch (linkErr) {
      console.error(`[getCustomRequests] Failed to generate WhatsApp links for request ${reqObj._id}:`, linkErr);
    }
    return {
      ...reqObj,
      whatsappLinks,
    };
  });

  const totalPages = Math.ceil(total / Number(limit));

  return sendSuccess(res, {
    requests,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages,
      hasNextPage: Number(page) < totalPages,
      hasPrevPage: Number(page) > 1,
    },
  });
});

/* ── GET /api/custom-requests/summary ───────────────────────────── */
export const getCustomRequestSummary = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const now = new Date();

  const [activeRequests, overdueRequests, debtAggregation, totalValueAgg] = await Promise.all([
    CustomRequest.countDocuments({
      vendor: vendorId,
      status: { $nin: ["completed", "cancelled"] },
    }),
    CustomRequest.countDocuments({
      vendor: vendorId,
      status: { $nin: ["completed", "cancelled"] },
      deadline: { $lt: now, $ne: null },
    }),
    CustomRequest.aggregate([
      {
        $match: {
          vendor: vendorId,
          status: { $ne: "cancelled" },
          balanceOwed: { $gt: 0 },
        },
      },
      {
        $group: {
          _id: null,
          totalBalance: { $sum: "$balanceOwed" },
        },
      },
    ]),
    CustomRequest.aggregate([
      {
        $match: {
          vendor: vendorId,
          status: { $ne: "cancelled" },
        },
      },
      {
        $group: {
          _id: null,
          totalAgreed: {
            $sum: {
              $cond: [
                { $gt: ["$agreedPrice", 0] },
                "$agreedPrice",
                { $ifNull: ["$estimatedPrice", 0] },
              ],
            },
          },
        },
      },
    ]),
  ]);

  const totalBalance = debtAggregation[0]?.totalBalance ?? 0;
  const totalAgreed = totalValueAgg[0]?.totalAgreed ?? 0;

  return sendSuccess(res, {
    activeCount: activeRequests,
    overdueCount: overdueRequests,
    totalBalanceOwed: totalBalance,
    totalAgreedValue: totalAgreed,
  });
});


/* ── GET /api/custom-requests/:id ───────────────────────────────── */
export const getCustomRequest = asyncHandler(async (req, res) => {
  const requestDoc = await CustomRequest.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  })
    .populate("customer", "name phone email instagram measurements notes tags")
    .populate("materials.supplier", "name phone category contactName")
    .populate("assignedTailor", "name email phone role");

  if (!requestDoc) {
    return sendError(res, "Custom request not found", 404);
  }

  const reqObj = requestDoc.toObject({ flattenMaps: true });
  reqObj.whatsappLinks = {
    quote: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "quote"),
    confirmed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "confirmed"),
    fitting: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "fitting"),
    completed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "completed"),
  };

  const existingInvoice = await Invoice.findOne({
    customRequest: requestDoc._id,
    vendor: req.vendor._id,
    status: { $ne: "cancelled" },
  }).select("_id invoiceNumber accessToken balanceDue totalAmount totalPaid status");

  if (existingInvoice) {
    reqObj.invoice = existingInvoice;
  }

  return sendSuccess(res, reqObj);
});

/* ── POST /api/custom-requests ──────────────────────────────────── */
export const createCustomRequest = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const {
    title,
    description = "",
    category = "clothing",
    customerName,
    customerPhone,
    customerEmail = "",
    measurements,
    materials,
    estimatedPrice = 0,
    agreedPrice = 0,
    depositPaid = 0,
    deadline,
    source = "dm",
    notes = "",
    assignedTailor,
  } = req.body;

  const parsedMeasurements = normalizeMeasurements(measurements);

  let parsedMaterials = materials;
  if (typeof materials === "string") {
    try {
      parsedMaterials = JSON.parse(materials);
    } catch {
      parsedMaterials = [];
    }
  }

  // Auto-find or create customer
  let customer = null;
  if (req.body.customerId) {
    customer = await Customer.findOne({ _id: req.body.customerId, vendor: vendorId });
  }
  if (!customer && customerPhone) {
    customer = await Customer.findOne({ vendor: vendorId, phone: customerPhone });
  }

  if (!customer) {
    customer = await Customer.create({
      vendor: vendorId,
      name: customerName,
      phone: customerPhone,
      email: customerEmail,
      measurements: parsedMeasurements,
    });
  } else {
    if (customerName) customer.name = customerName;
    if (customerEmail) customer.email = customerEmail;
    if (Object.keys(parsedMeasurements).length > 0) {
      if (!customer.measurements) customer.measurements = new Map();
      for (const [k, v] of Object.entries(parsedMeasurements)) {
        if (typeof customer.measurements.set === "function") {
          customer.measurements.set(k, String(v));
        } else {
          customer.measurements[k] = String(v);
        }
      }
    }
    await customer.save();
  }

  // Validate ownership of assignedTailor & materials[].supplier before uploading/creating
  const relationErr = await validateCustomRequestRelations(vendorId, {
    assignedTailor,
    materials: parsedMaterials,
  });
  if (relationErr) {
    return sendError(res, relationErr, 400);
  }

  // Upload reference images if any (with automatic rollback on partial failure)
  const referenceImages = await uploadMultipleImages(req.files || []);

  // If no measurements provided in form, inherit clean measurements from customer's profile
  let finalMeasurements = parsedMeasurements;
  if (Object.keys(finalMeasurements).length === 0 && customer.measurements) {
    finalMeasurements = normalizeMeasurements(customer.measurements);
  }

  // Auto-assign tailor if creator is a tailor, or use explicit assignedTailor
  let resolvedTailor = assignedTailor || null;
  if (!resolvedTailor && req.teamMember && req.teamMember.role === "tailor") {
    resolvedTailor = req.teamMember._id;
  }

  const customRequest = await CustomRequest.create({
    vendor: vendorId,
    customer: customer._id,
    customerSnapshot: {
      name: customerName,
      phone: customerPhone,
      email: customerEmail,
    },
    title,
    description,
    category,
    referenceImages,
    measurements: finalMeasurements,
    materials: parsedMaterials || [],
    estimatedPrice: Number(estimatedPrice) || 0,
    agreedPrice: Number(agreedPrice) || 0,
    depositPaid: Number(depositPaid) || 0,
    deadline: deadline ? new Date(deadline) : null,
    source,
    notes,
    status: Number(depositPaid) > 0 ? "confirmed" : "inquiry",
    assignedTailor: resolvedTailor,
  });

  if (resolvedTailor) {
    await customRequest.populate("assignedTailor", "name email phone role");
  }


  const reqObj = customRequest.toObject({ flattenMaps: true });
  reqObj.whatsappLinks = {
    quote: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "quote"),
    confirmed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "confirmed"),
    fitting: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "fitting"),
    completed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "completed"),
  };

  await createNotification(vendorId, {
    title: "New Bespoke Request",
    message: `New request "${title}" recorded for ${customerName}.`,
    type: "order_status",
    actionUrl: `/dashboard/demands/${customRequest._id}`,
  });

  // Sync material requirements to suppliers if chosen
  await syncSupplierMaterials(customRequest);

  return sendSuccess(res, reqObj, "Custom request created successfully", 201);
});

/* ── PUT /api/custom-requests/:id ───────────────────────────────── */
export const updateCustomRequest = asyncHandler(async (req, res) => {
  const customRequest = await CustomRequest.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!customRequest) {
    return sendError(res, "Custom request not found", 404);
  }

  const prevStatus = customRequest.status;
  const {
    title,
    description,
    category,
    measurements,
    materials,
    estimatedPrice,
    agreedPrice,
    depositPaid,
    deadline,
    status,
    notes,
    whatsappSent,
    removeImageIds,
    assignedTailor,
  } = req.body;

  // 1. Validate inputs, JSON payloads, business guards & cross-tenant relations BEFORE touching Cloudinary
  let parsedMaterials = undefined;
  if (materials !== undefined) {
    if (typeof materials === "string") {
      try {
        parsedMaterials = JSON.parse(materials);
      } catch {
        return sendError(res, "Invalid JSON format for materials", 400);
      }
    } else if (Array.isArray(materials)) {
      parsedMaterials = materials;
    } else {
      return sendError(res, "Materials must be an array", 400);
    }
  }

  const relationErr = await validateCustomRequestRelations(req.vendor._id, {
    assignedTailor,
    materials: parsedMaterials,
  });
  if (relationErr) {
    return sendError(res, relationErr, 400);
  }

  let targetStatus = status !== undefined ? status : prevStatus;
  const effectiveAgreed = agreedPrice !== undefined ? Number(agreedPrice) : (customRequest.agreedPrice || 0);
  const effectiveEstimated = estimatedPrice !== undefined ? Number(estimatedPrice) : (customRequest.estimatedPrice || 0);
  const targetPrice = effectiveAgreed > 0 ? effectiveAgreed : effectiveEstimated;
  const effectiveDeposit = depositPaid !== undefined ? Number(depositPaid) : (customRequest.depositPaid || 0);
  const remainingBalance = Math.max(0, targetPrice - effectiveDeposit);

  // Auto-confirm bespoke demand if fully paid and currently inquiry or quoted
  if (status === undefined && remainingBalance <= 0 && targetPrice > 0 && ["inquiry", "quoted"].includes(prevStatus)) {
    targetStatus = "confirmed";
  }

  // Guard against completing bespoke demand with unpaid balance
  if (targetStatus === "completed" && remainingBalance > 0) {
    return sendError(
      res,
      `Cannot mark bespoke demand as completed while a balance of ₦${remainingBalance.toLocaleString()} is still due. Please record full payment before completing the order.`,
      400
    );
  }

  // 2. Process Cloudinary uploads & vendor-owned image removals after validation passes
  const newImages = await uploadMultipleImages(req.files || []);

  if (removeImageIds) {
    const requestedIds = Array.isArray(removeImageIds) ? removeImageIds : [removeImageIds];
    const ownedIds = new Set(customRequest.referenceImages.map((img) => img.publicId));
    const safeIdsToRemove = requestedIds.filter((id) => ownedIds.has(id));
    if (safeIdsToRemove.length > 0) {
      await deleteImages(safeIdsToRemove);
      customRequest.referenceImages = customRequest.referenceImages.filter(
        (img) => !safeIdsToRemove.includes(img.publicId)
      );
    }
  }

  if (newImages.length > 0) {
    const combined = [...customRequest.referenceImages, ...newImages];
    const excess = combined.slice(5);
    if (excess.length > 0) {
      await deleteImages(excess.map((img) => img.publicId)).catch(() => {});
    }
    customRequest.referenceImages = combined.slice(0, 5);
  }

  if (title !== undefined) customRequest.title = title;
  if (description !== undefined) customRequest.description = description;
  if (category !== undefined) customRequest.category = category;
  if (estimatedPrice !== undefined) customRequest.estimatedPrice = Number(estimatedPrice);
  if (agreedPrice !== undefined) customRequest.agreedPrice = Number(agreedPrice);
  if (depositPaid !== undefined) customRequest.depositPaid = effectiveDeposit;
  if (deadline !== undefined) customRequest.deadline = deadline ? new Date(deadline) : null;
  customRequest.status = targetStatus;
  if (notes !== undefined) customRequest.notes = notes;
  if (whatsappSent !== undefined) customRequest.whatsappSent = whatsappSent;
  if (assignedTailor !== undefined) {
    customRequest.assignedTailor =
      assignedTailor === "unassigned" || !assignedTailor ? null : assignedTailor;
  }

  // Record completion timestamp
  if (targetStatus === "completed" && !customRequest.completedAt) {
    customRequest.completedAt = new Date();
  } else if (targetStatus !== "completed") {
    customRequest.completedAt = null;
  }

  if (parsedMaterials !== undefined) {
    customRequest.materials = parsedMaterials;
  }

  if (measurements !== undefined) {
    customRequest.measurements = normalizeMeasurements(measurements);
  }

  await customRequest.save();
  await customRequest.populate("assignedTailor", "name email phone role");

  // Cancel only UNPAID linked invoices if bespoke demand is cancelled
  if (targetStatus === "cancelled") {
    await Invoice.updateMany(
      { customRequest: customRequest._id, totalPaid: { $lte: 0 }, status: { $ne: "cancelled" } },
      { $set: { status: "cancelled" } }
    );
  }

  // Sync supplier purchases
  await syncSupplierMaterials(customRequest);

  // If status changed, notify and synchronize customer LTV/orderCount on both completion & reversion
  if (targetStatus !== prevStatus) {
    await createNotification(customRequest.vendor, {
      title: "Bespoke Status Updated",
      message: `Request "${customRequest.title}" status changed to "${targetStatus}".`,
      type: "order_status",
      actionUrl: `/dashboard/demands/${customRequest._id}`,
    });

    if (customRequest.customer) {
      const finalRevenue = customRequest.agreedPrice || customRequest.estimatedPrice || 0;
      if (targetStatus === "completed" && prevStatus !== "completed") {
        await Customer.findByIdAndUpdate(customRequest.customer, {
          $inc: { ltv: finalRevenue, orderCount: 1 },
          $set: { lastOrderDate: new Date() },
        });
      } else if (prevStatus === "completed" && targetStatus !== "completed") {
        const cust = await Customer.findById(customRequest.customer);
        if (cust) {
          await Customer.findByIdAndUpdate(customRequest.customer, {
            $set: {
              ltv: Math.max(0, (cust.ltv || 0) - finalRevenue),
              orderCount: Math.max(0, (cust.orderCount || 0) - 1),
            },
          });
        }
      }
    }
  }

  const reqObj = customRequest.toObject({ flattenMaps: true });
  reqObj.whatsappLinks = {
    quote: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "quote"),
    confirmed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "confirmed"),
    fitting: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "fitting"),
    completed: buildCustomRequestWhatsAppLink(req.vendor, reqObj, "completed"),
  };

  return sendSuccess(res, reqObj, "Custom request updated successfully");
});

/* ── DELETE /api/custom-requests/:id ────────────────────────────── */
export const deleteCustomRequest = asyncHandler(async (req, res) => {
  const customRequest = await CustomRequest.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!customRequest) {
    return sendError(res, "Custom request not found", 404);
  }

  if (customRequest.status === "completed") {
    return sendError(res, "Completed bespoke requests cannot be deleted", 400);
  }

  const linkedInvoice = await Invoice.findOne({ customRequest: customRequest._id, status: { $ne: "cancelled" } });
  if (linkedInvoice) {
    return sendError(
      res,
      "Cannot delete bespoke order with active linked invoices. Please cancel or settle the invoices first.",
      400,
    );
  }

  // Cleanup reference images in Cloudinary
  if (customRequest.referenceImages?.length > 0) {
    const publicIds = customRequest.referenceImages.map((img) => img.publicId);
    await deleteImages(publicIds);
  }

  // Remove linked purchases from suppliers
  const suppliersWithPurchases = await Supplier.find({
    vendor: customRequest.vendor,
    "purchases.customRequest": customRequest._id,
  });

  for (const supp of suppliersWithPurchases) {
    supp.purchases = supp.purchases.filter(
      (p) => !p.customRequest || p.customRequest.toString() !== customRequest._id.toString()
    );
    await supp.save();
  }

  await customRequest.deleteOne();

  return sendSuccess(res, null, "Custom request deleted successfully");
});

/* ── PATCH /api/custom-requests/:id/materials/:materialIndex/toggle ── */
export const toggleMaterialAcquired = asyncHandler(async (req, res) => {
  const { id, materialIndex } = req.params;
  const customRequest = await CustomRequest.findOne({
    _id: id,
    vendor: req.vendor._id,
  });

  if (!customRequest) {
    return sendError(res, "Custom request not found", 404);
  }

  const idx = Number(materialIndex);
  if (!customRequest.materials[idx]) {
    return sendError(res, "Material item not found", 404);
  }

  customRequest.materials[idx].acquired = !customRequest.materials[idx].acquired;
  await customRequest.save();

  // Sync to supplier if assigned
  const mat = customRequest.materials[idx];
  if (mat.supplier) {
    const supplierId = typeof mat.supplier === "object" ? mat.supplier._id : mat.supplier;
    const supplier = await Supplier.findOne({ _id: supplierId, vendor: req.vendor._id });
    if (supplier) {
      const purchase = supplier.purchases.find(
        (p) =>
          p.customRequest &&
          p.customRequest.toString() === customRequest._id.toString() &&
          p.materialIndex === idx
      );
      if (purchase) {
        purchase.status = mat.acquired ? "delivered" : "ordered";
        purchase.paidAmount = mat.acquired ? purchase.amount : 0;
        await supplier.save();
      }
    }
  }

  return sendSuccess(
    res,
    customRequest.toObject({ flattenMaps: true }),
    "Material status updated"
  );
});

