import crypto from "node:crypto";
import validator from "validator";
import Invoice from "../models/invoiceModel.js";
import Vendor from "../models/vendorModel.js";
import Order from "../models/orderModel.js";
import Customer from "../models/customerModel.js";
import Product from "../models/productModel.js";
import CustomRequest from "../models/customRequestModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { initializeTransaction, verifyTransaction, createSubaccount } from "../services/paystack.service.js";
import { createNotification } from "../services/notification.service.js";
import { depleteInventory, restoreInventory } from "../services/inventory.service.js";
import { creditInvoicePayment, fromKobo } from "../services/paymentLedger.service.js";
import {
  sendOnlinePaymentConfirmationEmail,
  sendManualPaymentProofPromptEmail,
} from "../services/email.service.js";
import { generateInvoicePdf, generateReceiptPdf } from "../services/pdf.service.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import { roundNaira, toKobo } from "../utils/money.js";
import { getPrimaryFrontendUrl } from "../utils/html.js";
import { parsePagination } from "../utils/pagination.js";

/**
 * Generate a unique access token for public invoice links
 */
const generateAccessToken = () => {
  return "inv_" + crypto.randomBytes(12).toString("hex");
};

/**
 * Generate human-readable invoice number scoped by vendor e.g. INV-2026-F3A1-0042
 */
const generateInvoiceNumber = async (vendorId, retryCount = 0) => {
  const year = new Date().getFullYear();
  const vendorTag = vendorId.toString().slice(-4).toUpperCase();
  const count = await Invoice.countDocuments({ vendor: vendorId });
  const sequence = (count + 1 + retryCount).toString().padStart(4, "0");
  if (retryCount > 0) {
    const randomSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
    return `INV-${year}-${vendorTag}-${sequence}-${randomSuffix}`;
  }
  return `INV-${year}-${vendorTag}-${sequence}`;
};

/* ── POST /api/invoices ─────────────────────────────────────────── */
export const createInvoice = asyncHandler(async (req, res) => {
  const {
    orderId,
    customRequestId,
    customerId,
    customerSnapshot,
    items,
    totalAmount,
    depositRequired,
    initialPaid,
    dueDate,
    notes,
    terms,
  } = req.body;

  let invoiceItems = [];
  let invoiceTotal = 0;
  let invoiceDeposit = 0;
  let priorPaidAmount = 0;
  let invoiceCustomer = { name: "", phone: "", email: "", address: "" };
  let linkedOrder = null;
  let linkedCustomRequest = null;
  const initialPayments = [];

  // 1. If generated from an existing Order
  if (orderId) {
    linkedOrder = await Order.findOne({ _id: orderId, vendor: req.vendor._id });
    if (!linkedOrder) {
      return sendError(res, "Linked order not found", 404);
    }

    // Check if an active invoice already exists for this order to prevent duplicates
    const existingInvoice = await Invoice.findOne({
      order: orderId,
      vendor: req.vendor._id,
      status: { $ne: "cancelled" },
    });
    if (existingInvoice) {
      return sendSuccess(
        res,
        existingInvoice,
        `Invoice #${existingInvoice.invoiceNumber} has already been issued for this order with ₦${existingInvoice.balanceDue.toLocaleString()} balance due.`,
        200
      );
    }

    invoiceCustomer = {
      name: customerSnapshot?.name?.trim() || linkedOrder.customerSnapshot?.name || "Customer",
      phone: customerSnapshot?.phone?.trim() ?? (linkedOrder.customerSnapshot?.phone || ""),
      email: customerSnapshot?.email?.toLowerCase().trim() ?? (linkedOrder.customerSnapshot?.email || ""),
      address: customerSnapshot?.address?.trim() ?? (linkedOrder.customerSnapshot?.address || ""),
    };

    if (items && Array.isArray(items) && items.length > 0) {
      for (const item of items) {
        const productRef = item.productId || item.product;
        if (productRef) {
          const owned = await Product.exists({ _id: productRef, vendor: req.vendor._id });
          if (!owned) {
            return sendError(res, "One or more referenced products do not belong to your store", 400);
          }
        }
      }
      invoiceItems = items.map((item) => {
        const qty = Math.max(1, Number(item.quantity) || 1);
        const price = roundNaira(Math.max(0, Number(item.unitPrice) || 0));
        return {
          product: item.productId || item.product || null,
          description: item.description?.trim() || "Item",
          variantLabel: item.variantLabel?.trim() || "",
          quantity: qty,
          unitPrice: price,
          subtotal: roundNaira(qty * price),
        };
      });
      invoiceTotal = roundNaira(invoiceItems.reduce((acc, i) => acc + i.subtotal, 0));
    } else {
      invoiceItems = linkedOrder.items.map((item) => ({
        product: item.product || null,
        description: item.productName || "Product",
        variantLabel: item.variantLabel || "",
        quantity: item.quantity || 1,
        unitPrice: roundNaira(item.price || 0),
        subtotal: roundNaira((item.price || 0) * (item.quantity || 1)),
      }));
      invoiceTotal = roundNaira(linkedOrder.totalAmount || 0);
    }

    // Prior payment already paid outside the invoice
    priorPaidAmount = roundNaira(
      initialPaid !== undefined ? Math.max(0, Number(initialPaid)) : (linkedOrder.depositPaid || 0)
    );
    invoiceDeposit = roundNaira(depositRequired !== undefined ? Math.max(0, Number(depositRequired)) : 0);

    if (priorPaidAmount > 0) {
      initialPayments.push({
        reference: `PREV-ORD-${linkedOrder._id.toString().slice(-6).toUpperCase()}-${Date.now().toString().slice(-4)}`,
        amount: priorPaidAmount,
        channel: "manual_transfer",
        verifiedBy: "vendor_manual",
        status: "success",
        notes: "Prior deposit / payment recorded on linked order prior to invoice generation",
        paidAt: linkedOrder.createdAt || new Date(),
      });
    }
  }
  // 2. If generated from an existing Custom Bespoke Request / Demand
  else if (customRequestId) {
    linkedCustomRequest = await CustomRequest.findOne({
      _id: customRequestId,
      vendor: req.vendor._id,
    });
    if (!linkedCustomRequest) {
      return sendError(res, "Linked bespoke demand not found", 404);
    }

    // Check if an active invoice already exists for this bespoke demand
    const existingInvoice = await Invoice.findOne({
      customRequest: customRequestId,
      vendor: req.vendor._id,
      status: { $ne: "cancelled" },
    });
    if (existingInvoice) {
      return sendSuccess(
        res,
        existingInvoice,
        `Invoice #${existingInvoice.invoiceNumber} has already been issued for this bespoke demand with ₦${existingInvoice.balanceDue.toLocaleString()} balance due.`,
        200
      );
    }

    invoiceCustomer = {
      name: customerSnapshot?.name?.trim() || linkedCustomRequest.customerSnapshot?.name || "Bespoke Customer",
      phone: customerSnapshot?.phone?.trim() ?? (linkedCustomRequest.customerSnapshot?.phone || ""),
      email: customerSnapshot?.email?.toLowerCase().trim() ?? (linkedCustomRequest.customerSnapshot?.email || ""),
      address: customerSnapshot?.address?.trim() ?? "",
    };

    const bespokePrice = linkedCustomRequest.agreedPrice || linkedCustomRequest.estimatedPrice || 0;

    if (items && Array.isArray(items) && items.length > 0) {
      invoiceItems = items.map((item) => {
        const qty = Math.max(1, Number(item.quantity) || 1);
        const price = roundNaira(Math.max(0, Number(item.unitPrice) || 0));
        return {
          description: item.description?.trim() || "Item",
          variantLabel: item.variantLabel?.trim() || "",
          quantity: qty,
          unitPrice: price,
          subtotal: roundNaira(qty * price),
        };
      });
      invoiceTotal = roundNaira(invoiceItems.reduce((acc, i) => acc + i.subtotal, 0));
    } else {
      invoiceItems = [
        {
          description: `Bespoke Tailoring: ${linkedCustomRequest.title || "Custom Garment"}`,
          variantLabel: linkedCustomRequest.category ? `Category: ${linkedCustomRequest.category}` : "Bespoke Garment",
          quantity: 1,
          unitPrice: roundNaira(bespokePrice),
          subtotal: roundNaira(bespokePrice),
        },
      ];
      invoiceTotal = roundNaira(bespokePrice);
    }

    priorPaidAmount = roundNaira(
      initialPaid !== undefined ? Math.max(0, Number(initialPaid)) : (linkedCustomRequest.depositPaid || 0)
    );
    invoiceDeposit = roundNaira(depositRequired !== undefined ? Math.max(0, Number(depositRequired)) : 0);

    if (priorPaidAmount > 0) {
      initialPayments.push({
        reference: `PREV-DEM-${linkedCustomRequest._id.toString().slice(-6).toUpperCase()}-${Date.now().toString().slice(-4)}`,
        amount: priorPaidAmount,
        channel: "manual_transfer",
        verifiedBy: "vendor_manual",
        status: "success",
        notes: "Prior deposit recorded on bespoke tailoring demand prior to invoice generation",
        paidAt: linkedCustomRequest.createdAt || new Date(),
      });
    }
  }
  // 3. Custom Line Items from merchant scratch
  else {
    const rawCustomer = customerSnapshot || {
      name: req.body.customerName,
      phone: req.body.customerPhone || "",
      email: req.body.customerEmail || "",
      address: req.body.customerAddress || "",
    };

    if (!rawCustomer || !rawCustomer.name || !rawCustomer.name.trim()) {
      return sendError(res, "Customer name is required", 400);
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return sendError(res, "At least one invoice line item is required", 400);
    }

    // Validate available stock for catalog items to prevent invoicing extra unavailable stock
    for (const item of items) {
      const productRef = item.productId || item.product;
      const qty = Math.max(1, Number(item.quantity) || 1);

      if (productRef) {
        const prod = await Product.findOne({
          _id: productRef,
          vendor: req.vendor._id,
        });

        if (!prod) {
          return sendError(res, "One or more referenced products were not found in your store", 400);
        }

        const isReadyToWear = !prod.fulfillmentType || prod.fulfillmentType === "ready_to_wear";
        const variant =
          prod.variants.find((v) => v.label === item.variantLabel) ||
          prod.variants[0];

        if (isReadyToWear && variant && variant.quantity < qty) {
          return sendError(
            res,
            `Insufficient stock for "${prod.name}" (${variant.label || "Default"}). Available: ${variant.quantity}, Requested: ${qty}`,
            400,
          );
        }
      }
    }

    invoiceCustomer = {
      name: rawCustomer.name.trim(),
      phone: rawCustomer.phone?.trim() || "",
      email: rawCustomer.email?.toLowerCase().trim() || "",
      address: rawCustomer.address?.trim() || "",
    };

    invoiceItems = items.map((item) => {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const price = roundNaira(Math.max(0, Number(item.unitPrice) || 0));
      return {
        product: item.productId || item.product || null,
        description: item.description.trim(),
        variantLabel: item.variantLabel?.trim() || "",
        quantity: qty,
        unitPrice: price,
        subtotal: roundNaira(qty * price),
      };
    });

    invoiceTotal = roundNaira(invoiceItems.reduce((acc, i) => acc + i.subtotal, 0));

    priorPaidAmount = roundNaira(Math.max(0, Number(initialPaid || 0)));
    invoiceDeposit = roundNaira(depositRequired !== undefined ? Math.max(0, Number(depositRequired)) : 0);

    if (priorPaidAmount > 0) {
      initialPayments.push({
        reference: `INIT-CUST-${Date.now().toString().slice(-6)}`,
        amount: priorPaidAmount,
        channel: "manual_transfer",
        verifiedBy: "vendor_manual",
        status: "success",
        notes: "Initial payment / deposit credited upon invoice creation",
        paidAt: new Date(),
      });
    }
  }

  // Resolve or auto-create Customer document
  let resolvedCustomerId = customerId || null;

  if (resolvedCustomerId) {
    const existingCust = await Customer.findOne({
      _id: resolvedCustomerId,
      vendor: req.vendor._id,
    });
    if (!existingCust) {
      resolvedCustomerId = null;
    }
  }

  const cleanPhone = invoiceCustomer.phone?.trim();

  // If no customer ID was linked yet, search for existing customer by phone
  if (!resolvedCustomerId && cleanPhone) {
    const existingByPhone = await Customer.findOne({
      vendor: req.vendor._id,
      phone: cleanPhone,
    });

    if (existingByPhone) {
      resolvedCustomerId = existingByPhone._id;
      let changed = false;
      if (!existingByPhone.email && invoiceCustomer.email) {
        existingByPhone.email = invoiceCustomer.email;
        changed = true;
      }
      if (!existingByPhone.deliveryAddress?.street && invoiceCustomer.address) {
        existingByPhone.deliveryAddress = {
          street: invoiceCustomer.address,
          city: existingByPhone.deliveryAddress?.city || "",
          state: existingByPhone.deliveryAddress?.state || "",
        };
        changed = true;
      }
      if (changed) {
        await existingByPhone.save();
      }
    }
  }

  // If still not found and we have valid customer info, auto-create the new Customer!
  if (!resolvedCustomerId && invoiceCustomer.name && cleanPhone) {
    try {
      const newCustomer = await Customer.create({
        vendor: req.vendor._id,
        name: invoiceCustomer.name,
        phone: cleanPhone,
        email: invoiceCustomer.email || "",
        deliveryAddress: invoiceCustomer.address
          ? { street: invoiceCustomer.address }
          : undefined,
      });
      resolvedCustomerId = newCustomer._id;
    } catch (custErr) {
      console.warn("[Invoice] Auto-create customer notice:", custErr?.message);
    }
  } else if (!resolvedCustomerId && linkedOrder?.customer) {
    resolvedCustomerId = linkedOrder.customer;
  } else if (!resolvedCustomerId && linkedCustomRequest?.customer) {
    resolvedCustomerId = linkedCustomRequest.customer;
  }

  // If this invoice was created from scratch (manual invoice without pre-existing order or bespoke demand),
  // automatically create a new Order so items, customer, and payments are tracked in the orders management system!
  let newlyCreatedOrder = null;
  if (!linkedOrder && !linkedCustomRequest) {
    const orderItems = invoiceItems.map((item) => ({
      product: item.product || null,
      productName: item.description || "Custom Item",
      variantLabel: item.variantLabel?.trim() || "Standard",
      price: item.unitPrice,
      quantity: item.quantity,
    }));

    let orderStatus = "pending";
    if (invoiceTotal > 0 && priorPaidAmount >= invoiceTotal) {
      orderStatus = "confirmed";
    }

    newlyCreatedOrder = await Order.create({
      vendor: req.vendor._id,
      customer: resolvedCustomerId,
      customerSnapshot: {
        name: invoiceCustomer.name,
        phone: invoiceCustomer.phone || "N/A",
        email: invoiceCustomer.email || "",
      },
      deliveryAddress: invoiceCustomer.address
        ? { street: invoiceCustomer.address }
        : undefined,
      items: orderItems,
      totalAmount: invoiceTotal,
      depositPaid: priorPaidAmount,
      status: orderStatus,
      source: "dm",
      notes: notes?.trim() || "Created from manual invoice",
      completedAt: null,
    });

    // If order was created confirmed (fully paid upfront upon creation), deplete inventory
    if (orderStatus === "confirmed") {
      try {
        await depleteInventory(newlyCreatedOrder);
        newlyCreatedOrder.stockDepleted = true;
        await newlyCreatedOrder.save();
      } catch (depleteErr) {
        console.warn(
          "[Invoice] Deplete inventory notice for manual order:",
          depleteErr?.message,
        );
      }
    }

    linkedOrder = newlyCreatedOrder;
  }

  const balanceDue = Math.max(0, invoiceTotal - priorPaidAmount);
  const invoiceStatus =
    balanceDue <= 0 && invoiceTotal > 0
      ? "paid"
      : priorPaidAmount > 0
      ? "partially_paid"
      : "issued";

  let invoice = null;
  let attempts = 0;

  while (!invoice && attempts < 3) {
    try {
      const invoiceNumber = await generateInvoiceNumber(req.vendor._id, attempts);
      const accessToken = generateAccessToken();

      invoice = await Invoice.create({
        vendor: req.vendor._id,
        order: linkedOrder ? linkedOrder._id : null,
        customRequest: linkedCustomRequest ? linkedCustomRequest._id : null,
        customer: resolvedCustomerId,
        invoiceNumber,
        accessToken,
        customerSnapshot: invoiceCustomer,
        items: invoiceItems,
        totalAmount: invoiceTotal,
        depositRequired: invoiceDeposit,
        totalPaid: priorPaidAmount,
        balanceDue,
        status: invoiceStatus,
        paymentHistory: initialPayments,
        isWatermarked: (req.vendor.subscriptionPlan || "free") === "free",
        dueDate: dueDate ? new Date(dueDate) : null,
        notes: notes?.trim() || "",
        terms: terms?.trim() || undefined,
      });
    } catch (createErr) {
      if (createErr.code === 11000 && createErr.keyPattern?.invoiceNumber) {
        attempts++;
        if (attempts >= 3) {
          if (newlyCreatedOrder) {
            if (newlyCreatedOrder.stockDepleted) {
              await restoreInventory(newlyCreatedOrder).catch(() => {});
            }
            await Order.findByIdAndDelete(newlyCreatedOrder._id).catch(() => {});
          }
          throw createErr;
        }
        continue;
      }
      if (newlyCreatedOrder) {
        if (newlyCreatedOrder.stockDepleted) {
          await restoreInventory(newlyCreatedOrder).catch(() => {});
        }
        await Order.findByIdAndDelete(newlyCreatedOrder._id).catch(() => {});
      }
      throw createErr;
    }
  }

  // Sync pre-existing linked Order or CustomRequest ONLY AFTER Invoice is persisted
  if (orderId && linkedOrder && priorPaidAmount > (linkedOrder.depositPaid || 0)) {
    linkedOrder.depositPaid = priorPaidAmount;
    if (linkedOrder.depositPaid >= linkedOrder.totalAmount && linkedOrder.status === "pending") {
      linkedOrder.status = "confirmed";
      if (!linkedOrder.stockDepleted) {
        try {
          await depleteInventory(linkedOrder);
          linkedOrder.stockDepleted = true;
        } catch (invErr) {
          console.warn("[Invoice] Linked order stock depletion warning:", invErr.message);
        }
      }
    }
    await linkedOrder.save();
  } else if (customRequestId && linkedCustomRequest && priorPaidAmount > (linkedCustomRequest.depositPaid || 0)) {
    const bespokePrice = linkedCustomRequest.agreedPrice || linkedCustomRequest.estimatedPrice || 0;
    linkedCustomRequest.depositPaid = priorPaidAmount;
    if (linkedCustomRequest.depositPaid >= bespokePrice && linkedCustomRequest.status === "quoted") {
      linkedCustomRequest.status = "confirmed";
    }
    await linkedCustomRequest.save();
  }

  return sendSuccess(res, invoice, "Invoice created successfully", 201);
});

/* ── GET /api/invoices ──────────────────────────────────────────── */
export const getInvoices = asyncHandler(async (req, res) => {
  const { status, search } = req.query;
  const { page, limit, skip } = parsePagination(req.query, {
    defaultPage: 1,
    defaultLimit: 20,
    maxLimit: 100,
  });

  const query = { vendor: req.vendor._id };

  if (status && status !== "all") {
    query.status = status;
  }

  if (req.query.orderId) {
    query.order = req.query.orderId;
  }

  if (req.query.customRequestId) {
    query.customRequest = req.query.customRequestId;
  }

  if (search && search.trim()) {
    const s = escapeRegex(search.trim());
    query.$or = [
      { invoiceNumber: { $regex: s, $options: "i" } },
      { "customerSnapshot.name": { $regex: s, $options: "i" } },
      { "customerSnapshot.phone": { $regex: s, $options: "i" } },
    ];
  }

  const [invoices, total] = await Promise.all([
    Invoice.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("order", "status totalAmount depositPaid")
      .populate("customRequest", "status agreedPrice depositPaid"),
    Invoice.countDocuments(query),
  ]);

  // Aggregate Vendor Invoice Metrics
  const metricsAgg = await Invoice.aggregate([
    { $match: { vendor: req.vendor._id, status: { $ne: "cancelled" } } },
    {
      $group: {
        _id: null,
        totalInvoiced: { $sum: "$totalAmount" },
        totalCollected: { $sum: "$totalPaid" },
        totalOutstanding: { $sum: "$balanceDue" },
        totalCount: { $sum: 1 },
      },
    },
  ]);

  const metrics = metricsAgg[0] || {
    totalInvoiced: 0,
    totalCollected: 0,
    totalOutstanding: 0,
    totalCount: 0,
  };

  return sendSuccess(res, {
    invoices,
    metrics,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

/* ── GET /api/invoices/:id ──────────────────────────────────────── */
export const getInvoiceById = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  })
    .populate("order")
    .populate("customRequest");

  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  return sendSuccess(res, invoice);
});

/* ── GET /api/invoices/public/:token ────────────────────────────── */
export const getPublicInvoiceByToken = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({ accessToken: req.params.token })
    .populate({
      path: "vendor",
      select: "businessName handle phone email logo socials storefrontSettings payoutAccount",
    });

  if (!invoice) {
    return sendError(res, "Invoice not found or link is invalid", 404);
  }

  const isOnlinePaymentEnabled = process.env.ENABLE_INVOICE_ONLINE_PAYMENT === "true";
  const invoiceObj = invoice.toObject();
  invoiceObj.allowOnlinePayment = isOnlinePaymentEnabled;

  // Strip internal payout identifiers (subaccount code & bank code) from public response
  if (invoiceObj.vendor?.payoutAccount) {
    invoiceObj.vendor.payoutAccount = {
      bankName: invoiceObj.vendor.payoutAccount.bankName || "",
      accountNumber: invoiceObj.vendor.payoutAccount.accountNumber || "",
      accountName: invoiceObj.vendor.payoutAccount.accountName || "",
      isVerified: Boolean(invoiceObj.vendor.payoutAccount.isVerified),
    };
  }

  return sendSuccess(res, invoiceObj);
});

/* ── POST /api/invoices/public/:token/pay ───────────────────────── */
export const initializeInvoicePayment = asyncHandler(async (req, res) => {
  if (process.env.ENABLE_INVOICE_ONLINE_PAYMENT !== "true") {
    return sendError(
      res,
      "Online card checkout is temporarily disabled. Please pay via Direct Bank Transfer.",
      403
    );
  }

  const { token } = req.params;
  const { amount, email } = req.body;

  const invoice = await Invoice.findOne({ accessToken: token }).populate("vendor");
  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.status === "paid" || invoice.balanceDue <= 0) {
    return sendError(res, "This invoice is already paid in full", 400);
  }

  if (invoice.status === "cancelled") {
    return sendError(res, "This invoice has been cancelled", 400);
  }

  if (email && !validator.isEmail(String(email).trim())) {
    return sendError(res, "Please provide a valid email address", 400);
  }

  // Determine payment amount (in Naira); reject explicitly invalid/negative values
  let payAmount;
  if (amount === undefined || amount === null || amount === "") {
    payAmount = roundNaira(invoice.balanceDue);
  } else {
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return sendError(res, "Payment amount must be greater than zero", 400);
    }
    if (parsed > roundNaira(invoice.balanceDue + 0.01)) {
      return sendError(
        res,
        `Payment amount cannot exceed remaining balance of ₦${invoice.balanceDue.toLocaleString("en-NG")}`,
        400
      );
    }
    payAmount = roundNaira(Math.min(parsed, invoice.balanceDue));
  }

  const amountInKobo = toKobo(payAmount);

  const sanitizeLocalPart = (str) =>
    (str || "").toLowerCase().replace(/[^a-z0-9]/g, "") || "customer";

  const customerEmail =
    email?.trim() ||
    invoice.customerSnapshot?.email ||
    `${sanitizeLocalPart(invoice.customerSnapshot?.name)}@tryvendra.ng`;

  const frontendUrl = getPrimaryFrontendUrl();

  const payload = {
    email: customerEmail,
    amount: amountInKobo,
    callback_url: `${frontendUrl}/i/${invoice.accessToken}`,
    metadata: {
      invoiceId: invoice._id.toString(),
      accessToken: invoice.accessToken,
      vendorId: invoice.vendor._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      amountPaidNaira: payAmount,
      customerName: invoice.customerSnapshot?.name,
    },
  };

  // Route directly to vendor via Paystack Subaccount if configured
  if (invoice.vendor.payoutAccount?.paystackSubaccountCode) {
    payload.subaccount = invoice.vendor.payoutAccount.paystackSubaccountCode;
    payload.bearer = "subaccount";
  }

  let paystackRes;
  try {
    paystackRes = await initializeTransaction(payload);
  } catch (paystackErr) {
    const isSubaccountErr =
      Boolean(payload.subaccount) &&
      (paystackErr.message?.toLowerCase().includes("subaccount") ||
        paystackErr.paystackCode === "invalid_params" ||
        paystackErr.statusCode === 404 ||
        paystackErr.statusCode === 400);

    if (isSubaccountErr) {
      console.warn(
        `[initializeInvoicePayment] Subaccount ${payload.subaccount} failed (${paystackErr.message}). Attempting self-healing recreation for vendor ${invoice.vendor._id}...`
      );

      let healedSubaccount = null;
      if (
        invoice.vendor.payoutAccount?.accountNumber &&
        invoice.vendor.payoutAccount?.bankCode
      ) {
        try {
          const newSub = await createSubaccount({
            businessName: `${invoice.vendor.businessName} (${invoice.vendor.payoutAccount.accountName || "Merchant"})`,
            settlementBank: invoice.vendor.payoutAccount.bankCode.trim(),
            accountNumber: invoice.vendor.payoutAccount.accountNumber.trim(),
            percentageCharge: 0,
          });
          if (newSub?.subaccount_code) {
            healedSubaccount = newSub.subaccount_code;
            await Vendor.findByIdAndUpdate(invoice.vendor._id, {
              "payoutAccount.paystackSubaccountCode": healedSubaccount,
            });
            console.log(
              `[initializeInvoicePayment] Successfully healed live subaccount: ${healedSubaccount}`
            );
          }
        } catch (healErr) {
          console.error(
            `[initializeInvoicePayment] Could not recreate subaccount:`,
            healErr.message
          );
        }
      }

      if (healedSubaccount) {
        payload.subaccount = healedSubaccount;
        payload.bearer = "subaccount";
        paystackRes = await initializeTransaction(payload);
      } else {
        // Fall back to main account so customer checkout is never blocked
        delete payload.subaccount;
        delete payload.bearer;
        paystackRes = await initializeTransaction(payload);

        createNotification(invoice.vendor._id, {
          title: "Bank Account Reconnection Needed",
          message:
            "An online invoice payment was processed, but direct settlement to your bank account could not be routed. Please reconnect your bank account in Settings > Payouts.",
          type: "system",
        }).catch(() => {});
      }
    } else {
      throw paystackErr;
    }
  }

  return sendSuccess(res, paystackRes, "Payment initialized successfully");
});

/* ── POST /api/invoices/public/:token/manual-proof ──────────────── */
export const submitManualPaymentProof = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const { amount, bankSenderName, reference, notes } = req.body;

  const proofAmount = roundNaira(amount);
  if (!Number.isFinite(proofAmount) || proofAmount <= 0) {
    return sendError(res, "Please provide a valid transfer amount", 400);
  }

  const invoice = await Invoice.findOne({ accessToken: token });
  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.status === "cancelled") {
    return sendError(res, "This invoice has been cancelled and cannot accept payments", 400);
  }

  if (invoice.status === "paid" || invoice.balanceDue <= 0) {
    return sendError(res, "This invoice is already paid in full", 400);
  }

  if (proofAmount > roundNaira(invoice.balanceDue + 0.01)) {
    return sendError(
      res,
      `Transfer amount (₦${proofAmount.toLocaleString("en-NG")}) exceeds remaining balance (₦${invoice.balanceDue.toLocaleString("en-NG")})`,
      400
    );
  }

  invoice.manualPaymentProofs.push({
    amount: proofAmount,
    bankSenderName: bankSenderName?.trim() || "",
    reference: reference?.trim() || "",
    notes: notes?.trim() || "",
    status: "pending",
    submittedAt: new Date(),
  });

  await invoice.save();

  try {
    await createNotification(invoice.vendor, {
      title: "New Payment Proof Uploaded",
      message: `Customer ${invoice.customerSnapshot?.name || "Customer"} submitted a payment proof of ₦${proofAmount.toLocaleString("en-NG")} for Invoice #${invoice.invoiceNumber}. Please verify.`,
      type: "payment",
      actionUrl: `/dashboard/invoices/${invoice._id}`,
    });
  } catch (notifErr) {
    console.error("[Payment Proof In-App Notification Error]", notifErr.message);
  }

  try {
    const vendor = await Vendor.findById(invoice.vendor);
    if (vendor?.email) {
      const frontendUrl = getPrimaryFrontendUrl();
      await sendManualPaymentProofPromptEmail(vendor.email, {
        vendorName: vendor.businessName || "Merchant",
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customerSnapshot?.name || "Customer",
        amount: proofAmount,
        senderName: bankSenderName?.trim() || "",
        reference: reference?.trim() || "",
        reviewUrl: `${frontendUrl}/dashboard/invoices/${invoice._id}`,
      });
    }
  } catch (emailErr) {
    console.error("[Payment Proof Prompt Email Error]", emailErr.message);
  }

  return sendSuccess(
    res,
    invoice.manualPaymentProofs[invoice.manualPaymentProofs.length - 1],
    "Payment proof submitted successfully. The vendor has been notified to verify."
  );
});

/* ── PATCH /api/invoices/:id/manual-payment ─────────────────────── */
export const recordManualPayment = asyncHandler(async (req, res) => {
  const { amount, channel = "cash", notes } = req.body;
  const payAmount = roundNaira(amount);

  if (!Number.isFinite(payAmount) || payAmount <= 0) {
    return sendError(res, "Valid payment amount is required", 400);
  }

  const paymentRef = `MANUAL-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

  const { invoice } = await creditInvoicePayment({
    invoiceId: req.params.id,
    expectedVendorId: req.vendor._id,
    reference: paymentRef,
    amountNaira: payAmount,
    channel,
    paidAt: new Date(),
    verifiedBy: "vendor_manual",
    notes: notes?.trim() || "Manual payment recorded by vendor",
    useGlobalLedger: false,
    sendNotifications: true,
  });

  await invoice.populate("order");
  await invoice.populate("customRequest");

  return sendSuccess(res, invoice, `Recorded ₦${payAmount.toLocaleString("en-NG")} payment successfully`);
});

/* ── PATCH /api/invoices/:id/verify-proof ───────────────────────── */
export const verifyManualPaymentProof = asyncHandler(async (req, res) => {
  const { proofId, action } = req.body;

  if (!["approve", "reject"].includes(action)) {
    return sendError(res, "Action must be 'approve' or 'reject'", 400);
  }

  const invoice = await Invoice.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.status === "cancelled") {
    return sendError(res, "Cannot verify payment proofs on a cancelled invoice", 400);
  }

  const proof = invoice.manualPaymentProofs.id(proofId);
  if (!proof) {
    return sendError(res, "Payment proof record not found", 404);
  }

  if (proof.status !== "pending") {
    return sendError(res, `Proof has already been ${proof.status}`, 400);
  }

  if (action === "approve") {
    const proofRef = proof.reference || `PROOF-${proof._id}`;
    // Credit atomically first (checks balanceDue / prevents overpayment)
    const { invoice: credited } = await creditInvoicePayment({
      invoiceId: invoice._id,
      expectedVendorId: req.vendor._id,
      reference: proofRef,
      amountNaira: proof.amount,
      channel: "manual_transfer",
      paidAt: proof.submittedAt || new Date(),
      verifiedBy: "vendor_manual",
      notes: `Bank Transfer verified from ${proof.bankSenderName || "Customer"}`,
      useGlobalLedger: false,
      sendNotifications: false,
    });

    const creditedProof = credited.manualPaymentProofs.id(proofId);
    if (creditedProof) {
      creditedProof.status = "approved";
      creditedProof.reviewedAt = new Date();
      await credited.save();
    }

    await credited.populate("order");
    await credited.populate("customRequest");

    if (credited.customerSnapshot?.email) {
      try {
        const frontendUrl = getPrimaryFrontendUrl();
        await sendOnlinePaymentConfirmationEmail(credited.customerSnapshot.email, {
          customerName: credited.customerSnapshot?.name || "Customer",
          invoiceNumber: credited.invoiceNumber,
          amountPaid: proof.amount,
          balanceRemaining: credited.balanceDue,
          storeName: req.vendor.businessName || "Vendra Store",
          viewUrl: `${frontendUrl}/i/${credited.accessToken}`,
        });
      } catch (receiptErr) {
        console.error("[Proof Approval Receipt Error]", receiptErr.message);
      }
    }

    return sendSuccess(res, credited, "Payment proof approved and balance updated");
  }

  proof.status = "rejected";
  proof.reviewedAt = new Date();
  await invoice.save();
  await invoice.populate("order");
  await invoice.populate("customRequest");

  return sendSuccess(res, invoice, "Payment proof rejected");
});

/* ── PATCH /api/invoices/:id/cancel ─────────────────────────────── */
export const cancelInvoice = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.totalPaid > 0) {
    return sendError(res, "Cannot cancel an invoice with payments recorded", 400);
  }

  invoice.status = "cancelled";
  await invoice.save();

  return sendSuccess(res, invoice, "Invoice cancelled successfully");
});

/* ── POST /api/invoices/public/:token/verify ─────────────────────── */
export const verifyInvoicePayment = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const { reference } = req.body;

  if (!reference) {
    return sendError(res, "Transaction reference is required", 400);
  }

  const invoice = await Invoice.findOne({ accessToken: token }).populate("vendor");
  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.status === "cancelled") {
    return sendError(res, "Cannot process payment on a cancelled invoice", 400);
  }

  const existingPayment = invoice.paymentHistory?.find(
    (p) => p.reference === reference
  );
  if (existingPayment) {
    return sendSuccess(res, invoice, "Payment already recorded");
  }

  const paymentData = await verifyTransaction(reference);
  if (!paymentData || paymentData.status !== "success") {
    return sendError(
      res,
      `Payment verification failed: ${paymentData?.gateway_response || "Transaction was not successful"}`,
      400
    );
  }

  const currency = String(paymentData.currency || "NGN").toUpperCase();
  if (currency !== "NGN") {
    return sendError(res, `Unsupported payment currency: ${currency}`, 400);
  }

  // Strictly bind Paystack transaction metadata to this exact invoice to prevent cross-invoice replay
  const metaInvoiceId = paymentData.metadata?.invoiceId;
  if (!metaInvoiceId || metaInvoiceId.toString() !== invoice._id.toString()) {
    return sendError(res, "Transaction reference does not match this invoice", 403);
  }

  const paidNaira = fromKobo(paymentData.amount);

  const { invoice: updatedInvoice, alreadyProcessed } = await creditInvoicePayment({
    invoiceId: invoice._id,
    reference: paymentData.reference,
    amountNaira: paidNaira,
    channel: paymentData.channel || "card",
    paidAt: paymentData.paid_at ? new Date(paymentData.paid_at) : new Date(),
    verifiedBy: "paystack",
    notes: `Online checkout via ${paymentData.channel || "card"}`,
    useGlobalLedger: true,
    sendNotifications: true,
  });

  return sendSuccess(
    res,
    updatedInvoice,
    alreadyProcessed
      ? "Payment already recorded"
      : "Payment verified and invoice updated successfully"
  );
});

/* ── GET /api/invoices/:id/pdf (Protected Vendor Download) ───────── */
export const downloadInvoicePdf = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  const vendor = (await Vendor.findById(req.vendor._id)) || {};
  const pdfBuffer = await generateInvoicePdf(invoice, vendor);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`
  );
  res.setHeader("Content-Length", pdfBuffer.length);

  return res.send(pdfBuffer);
});

/* ── GET /api/invoices/:id/receipt/pdf (Protected Vendor Download) ── */
export const downloadReceiptPdf = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({
    _id: req.params.id,
    vendor: req.vendor._id,
  });

  if (!invoice) {
    return sendError(res, "Invoice not found", 404);
  }

  if (invoice.totalPaid <= 0) {
    return sendError(res, "No payments have been recorded for this invoice yet", 400);
  }

  let selectedPayment = null;
  if (req.query.paymentId) {
    selectedPayment = invoice.paymentHistory?.id(req.query.paymentId);
    if (!selectedPayment) {
      return sendError(res, "Specified payment record not found on this invoice", 404);
    }
  } else if (invoice.paymentHistory?.length > 0) {
    selectedPayment = invoice.paymentHistory[invoice.paymentHistory.length - 1];
  }

  const vendor = (await Vendor.findById(req.vendor._id)) || {};
  const pdfBuffer = await generateReceiptPdf(invoice, vendor, selectedPayment);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="Receipt-${invoice.invoiceNumber}.pdf"`
  );
  res.setHeader("Content-Length", pdfBuffer.length);

  return res.send(pdfBuffer);
});

/* ── GET /api/invoices/public/:token/pdf (Public Customer Download) ── */
export const downloadPublicInvoicePdf = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({ accessToken: req.params.token });

  if (!invoice) {
    return sendError(res, "Invoice not found or link is invalid", 404);
  }

  if (invoice.status === "cancelled") {
    return sendError(res, "This invoice has been cancelled", 400);
  }

  const vendor = (await Vendor.findById(invoice.vendor)) || {};
  const pdfBuffer = await generateInvoicePdf(invoice, vendor);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`
  );
  res.setHeader("Content-Length", pdfBuffer.length);

  return res.send(pdfBuffer);
});

/* ── GET /api/invoices/public/:token/receipt/pdf (Public Customer Download) ── */
export const downloadPublicReceiptPdf = asyncHandler(async (req, res) => {
  const invoice = await Invoice.findOne({ accessToken: req.params.token });

  if (!invoice) {
    return sendError(res, "Invoice not found or link is invalid", 404);
  }

  if (invoice.totalPaid <= 0) {
    return sendError(res, "No payments have been recorded on this invoice yet", 400);
  }

  let selectedPayment = null;
  if (req.query.paymentId) {
    selectedPayment = invoice.paymentHistory?.id(req.query.paymentId);
    if (!selectedPayment) {
      return sendError(res, "Specified payment record not found on this invoice", 404);
    }
  } else if (invoice.paymentHistory?.length > 0) {
    selectedPayment = invoice.paymentHistory[invoice.paymentHistory.length - 1];
  }

  const vendor = (await Vendor.findById(invoice.vendor)) || {};
  const pdfBuffer = await generateReceiptPdf(invoice, vendor, selectedPayment);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="Receipt-${invoice.invoiceNumber}.pdf"`
  );
  res.setHeader("Content-Length", pdfBuffer.length);

  return res.send(pdfBuffer);
});

