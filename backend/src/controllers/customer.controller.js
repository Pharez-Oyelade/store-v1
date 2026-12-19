import Customer from "../models/customerModel.js";
import Order from "../models/orderModel.js";
import CustomRequest from "../models/customRequestModel.js";
import Invoice from "../models/invoiceModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";

const ALLOWED_CUSTOMER_SORTS = ["ltv", "orderCount", "createdAt", "updatedAt", "name", "lastOrderDate"];

/* ── GET /api/customers ─────────────────────────────────────────── */
export const getCustomers = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const { search, order = "desc" } = req.query;

  const { page, limit, skip, sort } = parsePagination(req.query, {
    defaultPage: 1,
    defaultLimit: 20,
    maxLimit: 200,
    allowedSorts: ALLOWED_CUSTOMER_SORTS,
    defaultSort: "ltv",
  });

  const filter = { vendor: vendorId };

  if (search && search.trim()) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { name: { $regex: escaped, $options: "i" } },
      { phone: { $regex: escaped, $options: "i" } },
      { email: { $regex: escaped, $options: "i" } },
    ];
  }

  const sortDir = order === "asc" ? 1 : -1;

  const [customers, total] = await Promise.all([
    Customer.find(filter)
      .sort({ [sort]: sortDir })
      .skip(skip)
      .limit(limit)
      .lean(),
    Customer.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    customers,
    pagination: buildPaginationMeta(total, page, limit),
  });
});

/* ── GET /api/customers/:id ─────────────────────────────────────── */
export const getCustomer = asyncHandler(async (req, res) => {
  const customer = await Customer.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!customer) {
    return sendError(res, "Customer not found", 404);
  }

  // Fetch the customer's recent order history (last 10 orders)
  const orders = await Order.find({
    vendor: req.vendor._id,
    customer: customer._id,
  })
    .sort({ createdAt: -1 })
    .limit(10)
    .select("items totalAmount depositPaid balanceOwed status createdAt")
    .lean();

  return sendSuccess(res, { ...customer.toObject({ flattenMaps: true }), orders });
});

/* ── PUT /api/customers/:id ─────────────────────────────────────── */
export const updateCustomer = asyncHandler(async (req, res) => {
  const customer = await Customer.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!customer) {
    return sendError(res, "Customer not found", 404);
  }

  const { notes, tags, instagram, email, measurements } = req.body;

  if (notes !== undefined) customer.notes = notes;
  if (tags !== undefined) customer.tags = tags;
  if (instagram !== undefined) customer.instagram = instagram;
  if (email !== undefined) customer.email = email;
  if (measurements !== undefined) customer.measurements = measurements;

  await customer.save();

  return sendSuccess(res, customer.toObject({ flattenMaps: true }), "Customer updated successfully");
});

/* ── DELETE /api/customers/:id ──────────────────────────────────── */
export const deleteCustomer = asyncHandler(async (req, res) => {
  const customer = await Customer.findOneAndDelete({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!customer) {
    return sendError(res, "Customer not found", 404);
  }

  // Null out dangling customer references while preserving order/invoice customerSnapshot
  await Promise.all([
    Order.updateMany({ vendor: req.vendor._id, customer: customer._id }, { $set: { customer: null } }),
    CustomRequest.updateMany({ vendor: req.vendor._id, customer: customer._id }, { $set: { customer: null } }),
    Invoice.updateMany({ vendor: req.vendor._id, customer: customer._id }, { $set: { customer: null } }),
  ]).catch(() => {});

  return sendSuccess(res, null, "Customer deleted successfully");
});
