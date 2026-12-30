import jwt from "jsonwebtoken";
import Vendor from "../models/vendorModel.js";
import Product from "../models/productModel.js";
import Customer from "../models/customerModel.js";
import Order from "../models/orderModel.js";
import CustomRequest from "../models/customRequestModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { normalizeOrderItems, depleteInventory } from "../services/inventory.service.js";
import { createNotification } from "../services/notification.service.js";
import { uploadMultipleImages } from "../services/cloudinary.service.js";
import { buildCustomRequestWhatsAppLink } from "../services/whatsapp.service.js";
import {
  verifyTransaction,
  initializeTransaction,
  createSubaccount,
} from "../services/paystack.service.js";
import {
  claimPaymentReference,
  markPaymentClaimSucceeded,
  releasePaymentClaim,
} from "../services/paymentLedger.service.js";
import {
  sendNewOrderNotificationEmail,
  sendCustomerOrderConfirmationEmail,
} from "../services/email.service.js";
import { roundNaira, toKobo } from "../utils/money.js";
import { getPrimaryFrontendUrl } from "../utils/html.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";

/* ── Helper: Authenticated Vendor Preview Check ──────────────────── */
function isAuthenticatedOwnerPreview(req, vendor) {
  if (req.query?.preview !== "true") return false;
  const token = req.cookies?.access_token;
  if (!token || !process.env.JWT_SECRET) return false;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    const tokenVendorId = decoded.isTeamMember
      ? decoded.vendorId?.toString()
      : decoded.id?.toString();
    return Boolean(tokenVendorId && tokenVendorId === vendor._id.toString());
  } catch {
    return false;
  }
}

/* ── Helper: Strip private image publicIds & sold metrics ─────────── */
function sanitizePublicProduct(product) {
  const { lowStockThreshold, vendor: _v, __v, ...rest } = product;
  return {
    ...rest,
    images: Array.isArray(rest.images)
      ? rest.images.map((img) => ({ url: img.url }))
      : [],
    variants: Array.isArray(rest.variants)
      ? rest.variants.map(({ sold, ...vRest }) => vRest)
      : [],
  };
}

/* ── Helper: Evaluate Storefront Readiness ──────────────────────── */
export async function checkStorefrontEligibility(vendor) {
  const isTypeChosen = vendor.businessType && vendor.businessType !== "unselected";
  const activeProductCount = await Product.countDocuments({
    vendor: vendor._id,
    status: "active",
  });

  const isEligible =
    Boolean(isTypeChosen) &&
    (vendor.businessType === "demand"
      ? Boolean(vendor.socials?.whatsapp || vendor.phone)
      : activeProductCount >= 2);

  const isPublished = Boolean(vendor.storefrontSettings?.isPublished);

  return {
    isTypeChosen: Boolean(isTypeChosen),
    activeProductCount,
    isEligible,
    isPublished,
    canBeLive: isEligible && isPublished,
  };
}

/* ── Helper: Validate & Compute Coupon Discount ──────────────────── */
function evaluateCoupon(vendor, couponCode, subtotal) {
  if (!couponCode || !String(couponCode).trim()) {
    return { coupon: null, discountAmount: 0, snapshot: { code: "", amount: 0, percentage: 0 } };
  }

  const cleanCode = String(couponCode).trim().toUpperCase();
  const coupon = (vendor.discounts || []).find(
    (d) => d.code === cleanCode && d.isActive
  );

  if (!coupon) {
    return { error: "Invalid or inactive coupon code", status: 404 };
  }

  const now = new Date();
  if (coupon.startDate && new Date(coupon.startDate) > now) {
    return { error: "This coupon code is not active yet", status: 400 };
  }
  if (coupon.endDate && new Date(coupon.endDate) < now) {
    return { error: "This coupon code has expired", status: 400 };
  }
  if (coupon.maxUses && (coupon.usedCount || 0) >= coupon.maxUses) {
    return { error: "This coupon code has reached its usage limit", status: 400 };
  }
  if (coupon.minOrderAmount && subtotal < coupon.minOrderAmount) {
    return {
      error: `Minimum order amount of ₦${coupon.minOrderAmount.toLocaleString("en-NG")} required for this coupon`,
      status: 400,
    };
  }

  let discountAmount = 0;
  let percentage = 0;
  if (coupon.type === "percentage") {
    const pct = Math.min(100, Math.max(0, Number(coupon.value) || 0));
    discountAmount = roundNaira((subtotal * pct) / 100);
    percentage = pct;
  } else {
    discountAmount = roundNaira(Math.min(Math.max(0, Number(coupon.value) || 0), subtotal));
  }

  return {
    coupon,
    discountAmount,
    snapshot: {
      code: coupon.code,
      amount: discountAmount,
      percentage,
    },
  };
}

/* ── Helper: Validate deliveryFee against vendor's deliveryRates ──── */
function resolveDeliveryFee(vendor, requestedFee, deliveryAddress = {}) {
  const rates = vendor.storefrontSettings?.deliveryRates || [];
  const parsedRequested = roundNaira(Math.max(0, Number(requestedFee) || 0));

  if (!Array.isArray(rates) || rates.length === 0) {
    return parsedRequested;
  }

  // If vendor configured rates, match by state/location or allow 0 for pickup
  if (parsedRequested === 0) return 0;

  const state = (deliveryAddress?.state || "").trim().toLowerCase();
  const city = (deliveryAddress?.city || "").trim().toLowerCase();

  const matchingByLocation = rates.find((r) => {
    const loc = (r.location || r.name || "").trim().toLowerCase();
    return loc && (loc === state || loc === city || state.includes(loc));
  });
  if (matchingByLocation && Number.isFinite(Number(matchingByLocation.price))) {
    return roundNaira(Math.max(0, Number(matchingByLocation.price)));
  }

  // Otherwise match an exact configured rate price to prevent arbitrary negative/tampered fees
  const exactRate = rates.find(
    (r) => roundNaira(Number(r.price)) === parsedRequested
  );
  if (exactRate) {
    return roundNaira(Math.max(0, Number(exactRate.price)));
  }

  // Default to lowest configured rate if none matched and non-zero requested
  const numericRates = rates
    .map((r) => Number(r.price))
    .filter((p) => Number.isFinite(p) && p >= 0);
  if (numericRates.length > 0) {
    return roundNaira(Math.min(...numericRates));
  }

  return parsedRequested;
}

/* ── GET /api/storefront/resolve-domain ───────────────────────────── */
export const resolveStorefrontDomain = asyncHandler(async (req, res) => {
  const domainQuery = (req.query.domain || "").toLowerCase().trim();

  if (!domainQuery) {
    return sendError(res, "Domain query parameter is required", 400);
  }

  const domain = domainQuery.split(":")[0];

  let vendor = await Vendor.findOne({
    "storefrontSettings.customDomain": domain,
    isActive: true,
  }).select(
    "businessName handle subscriptionPlan businessType storefrontSettings phone socials"
  );

  if (!vendor) {
    vendor = await Vendor.findOne({
      handle: domain,
      isActive: true,
    }).select(
      "businessName handle subscriptionPlan businessType storefrontSettings phone socials"
    );
  }

  if (!vendor) {
    return sendError(res, "No vendor associated with this domain", 404);
  }

  const plan = (vendor.subscriptionPlan || "free").toLowerCase();
  const isCustomDomainMatch = vendor.storefrontSettings?.customDomain === domain;

  if (isCustomDomainMatch) {
    if (vendor.storefrontSettings?.customDomainStatus !== "active") {
      return sendError(res, "Custom domain is not verified and active", 403);
    }

    const hasCustomDomainPrivilege = ["atelier", "maison"].includes(plan);
    if (!hasCustomDomainPrivilege) {
      return sendError(
        res,
        "Vendor's current subscription tier does not support custom domains",
        403
      );
    }
  }

  const { isEligible, isPublished, canBeLive } = await checkStorefrontEligibility(vendor);

  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");

  return sendSuccess(res, {
    handle: vendor.handle,
    businessName: vendor.businessName,
    businessType: vendor.businessType,
    subscriptionPlan: plan,
    isPublished,
    isEligible,
    canBeLive,
    customDomain: vendor.storefrontSettings?.customDomain || "",
    customDomainStatus: vendor.storefrontSettings?.customDomainStatus || "none",
  });
});

/* ── GET /api/storefront/:handle ────────────────────────────────── */
export const getVendorStorefront = asyncHandler(async (req, res) => {
  const { handle } = req.params;

  const vendor = await Vendor.findOne({
    handle: handle.toLowerCase(),
    isActive: true,
  }).select(
    "businessName handle phone bio logo location socials subscriptionPlan businessType category storefrontSettings discounts payoutAccount"
  );

  if (!vendor) {
    return sendError(res, "Store not found", 404);
  }

  const isPreview = isAuthenticatedOwnerPreview(req, vendor);
  const { activeProductCount, isEligible, isPublished, canBeLive } =
    await checkStorefrontEligibility(vendor);

  if (!isPreview && !canBeLive) {
    return sendError(res, "Store not found or not yet published", 404);
  }

  const vendorObj = vendor.toObject();
  const now = new Date();

  const activeCampaign = (vendorObj.discounts || []).find(
    (d) =>
      d.isActive &&
      d.showInAnnouncementBar &&
      (!d.startDate || new Date(d.startDate) <= now) &&
      (!d.endDate || new Date(d.endDate) > now)
  );

  vendorObj.activeCampaign = activeCampaign
    ? {
        code: activeCampaign.code,
        type: activeCampaign.type,
        value: activeCampaign.value,
        minOrderAmount: activeCampaign.minOrderAmount,
      }
    : null;

  delete vendorObj.discounts;

  vendorObj.hasOnlinePayment = Boolean(vendorObj.payoutAccount?.isVerified);
  delete vendorObj.payoutAccount;

  const plan = (vendorObj.subscriptionPlan || "free").toLowerCase();
  const isSinglePage = ["free", "stitch"].includes(plan);

  vendorObj.isPublished = isPublished;
  vendorObj.isEligible = isEligible;
  vendorObj.activeProductCount = activeProductCount;
  vendorObj.isSinglePage = isSinglePage;
  vendorObj.isPreviewMode = isPreview && !canBeLive;
  vendorObj.tierCapabilities = {
    plan,
    isSinglePage,
    hasCustomColors: !["free", "stitch"].includes(plan),
    hasNoticeBar: !["free", "stitch"].includes(plan),
    hasCustomDomain: ["atelier", "maison"].includes(plan),
    canRemoveWatermark: ["atelier", "maison"].includes(plan),
  };

  return sendSuccess(res, vendorObj);
});

/* ── GET /api/storefront/:handle/products ───────────────────────── */
export const getStorefrontProducts = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const { category } = req.query;
  const { page, limit, skip } = parsePagination(req.query, {
    defaultPage: 1,
    defaultLimit: 20,
    maxLimit: 100,
  });

  const vendor = await Vendor.findOne({
    handle: handle.toLowerCase(),
    isActive: true,
  }).select("_id businessName socials businessType storefrontSettings phone");

  if (!vendor) {
    return sendError(res, "Store not found", 404);
  }

  const isPreview = isAuthenticatedOwnerPreview(req, vendor);
  if (!isPreview) {
    const { canBeLive } = await checkStorefrontEligibility(vendor);
    if (!canBeLive) {
      return sendError(res, "Store not found or not yet published", 404);
    }
  }

  const filter = {
    vendor: vendor._id,
    status: "active",
  };
  if (category) filter.category = category;

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select(
        "name description category images hasVariants variantOptions variants basePrice status fulfillmentType leadTimeDays createdAt updatedAt"
      )
      .lean(),
    Product.countDocuments(filter),
  ]);

  const sanitizedProducts = products.map(sanitizePublicProduct);

  return sendSuccess(res, {
    products: sanitizedProducts,
    pagination: buildPaginationMeta(total, page, limit),
  });
});

/* ── GET /api/storefront/:handle/products/:productId ────────────── */
export const getStorefrontProduct = asyncHandler(async (req, res) => {
  const { handle, productId } = req.params;

  const vendor = await Vendor.findOne({
    handle: handle.toLowerCase(),
    isActive: true,
  }).select("_id businessName socials businessType storefrontSettings phone");

  if (!vendor) {
    return sendError(res, "Store not found", 404);
  }

  const isPreview = isAuthenticatedOwnerPreview(req, vendor);
  if (!isPreview) {
    const { canBeLive } = await checkStorefrontEligibility(vendor);
    if (!canBeLive) {
      return sendError(res, "Store not found or not yet published", 404);
    }
  }

  const product = await Product.findOne({
    _id: productId,
    vendor: vendor._id,
    status: "active",
  })
    .select(
      "name description category images hasVariants variantOptions variants basePrice status fulfillmentType leadTimeDays createdAt updatedAt"
    )
    .lean();

  if (!product) {
    return sendError(res, "Product not found or unavailable", 404);
  }

  return sendSuccess(res, {
    product: sanitizePublicProduct(product),
    vendor: {
      businessName: vendor.businessName,
      whatsapp: vendor.socials?.whatsapp || vendor.phone,
      phone: vendor.phone,
      themeColor: vendor.storefrontSettings?.themeColor || "#C88A2C",
      accentColor: vendor.storefrontSettings?.accentColor || "#E11D48",
      deliveryRates: vendor.storefrontSettings?.deliveryRates || [],
      businessType: vendor.businessType,
    },
  });
});

/* ── POST /api/storefront/:handle/validate-cart ─────────────────── */
export const validateStorefrontCart = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const { items = [], couponCode = "" } = req.body;

  const vendor = await Vendor.findOne({
    handle: handle.toLowerCase(),
    isActive: true,
  }).select("_id businessType storefrontSettings phone socials discounts");

  if (!vendor) return sendError(res, "Store not found", 404);
  const { canBeLive } = await checkStorefrontEligibility(vendor);
  if (!canBeLive) return sendError(res, "Store not found or not yet published", 404);

  const normalizedItems = await normalizeOrderItems(items, vendor._id, {
    allowCustomPricing: false,
    allowCustomItems: false,
    requireActiveProduct: true,
    checkStock: true,
  });

  if (normalizedItems.error) {
    return sendError(res, normalizedItems.error, 400);
  }

  const subtotal = roundNaira(
    normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  );

  const couponEval = evaluateCoupon(vendor, couponCode, subtotal);
  if (couponEval.error) {
    return sendSuccess(res, {
      items: normalizedItems,
      subtotal,
      couponValid: false,
      couponError: couponEval.error,
      discountAmount: 0,
    });
  }

  return sendSuccess(res, {
    items: normalizedItems,
    subtotal,
    couponValid: Boolean(couponEval.coupon),
    discountAmount: couponEval.discountAmount,
    coupon: couponEval.coupon
      ? {
          code: couponEval.coupon.code,
          type: couponEval.coupon.type,
          value: couponEval.coupon.value,
        }
      : null,
  });
});

/* ── POST /api/storefront/:handle/validate-coupon ───────────────── */
export const validateCoupon = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const { code, subtotal = 0 } = req.body;

  if (!code) {
    return sendError(res, "Coupon code is required", 400);
  }

  const vendor = await Vendor.findOne({
    handle: handle.toLowerCase(),
    isActive: true,
  }).select("_id businessType storefrontSettings phone socials discounts");

  if (!vendor) {
    return sendError(res, "Store not found", 404);
  }

  const { canBeLive } = await checkStorefrontEligibility(vendor);
  if (!canBeLive) {
    return sendError(res, "Store not found or not yet published", 404);
  }

  const orderSubtotal = roundNaira(Math.max(0, Number(subtotal) || 0));
  const evaluation = evaluateCoupon(vendor, code, orderSubtotal);

  if (evaluation.error) {
    return sendError(res, evaluation.error, evaluation.status || 400);
  }

  return sendSuccess(
    res,
    {
      code: evaluation.coupon.code,
      type: evaluation.coupon.type,
      value: evaluation.coupon.value,
      discountAmount: evaluation.discountAmount,
      newSubtotal: roundNaira(Math.max(0, orderSubtotal - evaluation.discountAmount)),
    },
    "Coupon applied successfully"
  );
});

/* ── POST /api/storefront/:handle/initialize-paystack ────────────── */
export const initializeStorefrontPaystack = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const {
    customerName,
    customerPhone,
    customerEmail,
    deliveryAddress = {},
    deliveryFee = 0,
    items = [],
    couponCode = "",
  } = req.body;

  const vendor = await Vendor.findOne({ handle: handle.toLowerCase(), isActive: true });
  if (!vendor) return sendError(res, "Store not found", 404);

  const { canBeLive } = await checkStorefrontEligibility(vendor);
  if (!canBeLive) return sendError(res, "Store not found or not yet published", 404);

  // Strictly enforce server-side catalog pricing and active status
  const normalizedItems = await normalizeOrderItems(items, vendor._id, {
    allowCustomPricing: false,
    allowCustomItems: false,
    requireActiveProduct: true,
    checkStock: true,
  });
  if (normalizedItems.error) return sendError(res, normalizedItems.error, 400);

  const subtotal = roundNaira(
    normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  );

  // Validate coupon strictly (including startDate, endDate, maxUses, minOrderAmount)
  const couponEval = evaluateCoupon(vendor, couponCode, subtotal);
  if (couponEval.error) {
    return sendError(res, couponEval.error, couponEval.status || 400);
  }

  const deliveryFeeNum = resolveDeliveryFee(vendor, deliveryFee, deliveryAddress);
  const totalAmount = roundNaira(Math.max(0, subtotal - couponEval.discountAmount + deliveryFeeNum));
  const amountInKobo = toKobo(totalAmount);

  if (amountInKobo <= 0) {
    return sendError(res, "Order total must be greater than zero", 400);
  }

  const reference = `VEN_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const cleanPhoneDigits = customerPhone ? String(customerPhone).replace(/\D/g, "") : Date.now().toString();
  const email = (customerEmail && String(customerEmail).trim()) || `customer_${cleanPhoneDigits}@tryvendra.ng`;

  const frontendUrl = getPrimaryFrontendUrl();
  const callbackUrl = `${frontendUrl}/store/${encodeURIComponent(handle)}/checkout?paystack_ref=${encodeURIComponent(reference)}`;

  const payload = {
    email,
    amount: amountInKobo,
    reference,
    callback_url: callbackUrl,
    metadata: {
      kind: "storefront_order",
      vendorId: vendor._id.toString(),
      storeHandle: vendor.handle,
      expectedAmountKobo: amountInKobo,
      custom_fields: [
        { display_name: "Customer Name", variable_name: "customer_name", value: customerName || "Customer" },
        { display_name: "Store Handle", variable_name: "store_handle", value: vendor.handle },
      ],
    },
  };

  // Route directly to vendor's Paystack subaccount when verified
  if (vendor.payoutAccount?.paystackSubaccountCode) {
    payload.subaccount = vendor.payoutAccount.paystackSubaccountCode;
    payload.bearer = "subaccount";
  }

  let paystackData;
  try {
    paystackData = await initializeTransaction(payload);
  } catch (paystackErr) {
    const isSubaccountErr =
      Boolean(payload.subaccount) &&
      (paystackErr.message?.toLowerCase().includes("subaccount") ||
        paystackErr.paystackCode === "invalid_params" ||
        paystackErr.statusCode === 404 ||
        paystackErr.statusCode === 400);

    if (isSubaccountErr) {
      let healedSubaccount = null;
      if (vendor.payoutAccount?.accountNumber && vendor.payoutAccount?.bankCode) {
        try {
          const newSub = await createSubaccount({
            businessName: `${vendor.businessName} (${vendor.payoutAccount.accountName || "Merchant"})`,
            settlementBank: vendor.payoutAccount.bankCode.trim(),
            accountNumber: vendor.payoutAccount.accountNumber.trim(),
            percentageCharge: 0,
          });
          if (newSub?.subaccount_code) {
            healedSubaccount = newSub.subaccount_code;
            await Vendor.findByIdAndUpdate(vendor._id, {
              "payoutAccount.paystackSubaccountCode": healedSubaccount,
            });
          }
        } catch (healErr) {
          console.error("[Storefront Paystack] Subaccount healing failed:", healErr.message);
        }
      }

      if (healedSubaccount) {
        payload.subaccount = healedSubaccount;
        payload.bearer = "subaccount";
        paystackData = await initializeTransaction(payload);
      } else {
        delete payload.subaccount;
        delete payload.bearer;
        paystackData = await initializeTransaction(payload);
      }
    } else {
      throw paystackErr;
    }
  }

  return sendSuccess(res, {
    ...paystackData,
    reference,
    amount: totalAmount,
    amountInKobo,
    subtotal,
    discountAmount: couponEval.discountAmount,
    deliveryFee: deliveryFeeNum,
  });
});

/* ── POST /api/storefront/:handle/orders ────────────────────────── */
export const createStorefrontOrder = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const {
    customerName,
    customerPhone,
    customerEmail = "",
    deliveryAddress = {},
    deliveryFee = 0,
    items,
    notes = "",
    paymentMethod = "whatsapp",
    paymentReference = "",
    couponCode = "",
  } = req.body;

  const vendor = await Vendor.findOne({ handle: handle.toLowerCase(), isActive: true });
  if (!vendor) return sendError(res, "Store not found", 404);

  const { canBeLive } = await checkStorefrontEligibility(vendor);
  if (!canBeLive) return sendError(res, "Store not found or not yet published", 404);

  const vendorId = vendor._id;

  // 1. Validate and normalize cart items STRICTLY from server catalog prices
  const normalizedItems = await normalizeOrderItems(items, vendorId, {
    allowCustomPricing: false,
    allowCustomItems: false,
    requireActiveProduct: true,
    checkStock: true,
  });
  if (normalizedItems.error) return sendError(res, normalizedItems.error, 400);

  const subtotal = roundNaira(
    normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  );

  // 2. Validate Coupon (do not increment usedCount until payment & order succeed)
  const couponEval = evaluateCoupon(vendor, couponCode, subtotal);
  if (couponEval.error) {
    return sendError(res, couponEval.error, couponEval.status || 400);
  }
  const discountAmount = couponEval.discountAmount;
  const discountSnapshot = couponEval.snapshot;

  const deliveryFeeNum = resolveDeliveryFee(vendor, deliveryFee, deliveryAddress);
  const totalAmount = roundNaira(Math.max(0, subtotal - discountAmount + deliveryFeeNum));
  const expectedAmountKobo = toKobo(totalAmount);

  // 3. Strictly verify Paystack payment if paymentMethod === "paystack"
  let depositPaid = 0;
  let orderStatus = "pending";
  let claimedPaystackRef = null;

  if (paymentMethod === "paystack") {
    if (!paymentReference || !String(paymentReference).trim()) {
      return sendError(res, "Payment reference is required for Paystack checkout", 400);
    }

    const verification = await verifyTransaction(paymentReference);
    if (!verification || verification.status !== "success") {
      return sendError(res, "Paystack payment verification failed", 400);
    }

    const currency = String(verification.currency || "NGN").toUpperCase();
    if (currency !== "NGN") {
      return sendError(res, `Unsupported payment currency: ${currency}`, 400);
    }

    const paidKobo = Math.round(Number(verification.amount) || 0);
    if (paidKobo < expectedAmountKobo) {
      return sendError(
        res,
        "Verified payment amount does not cover the order total",
        400
      );
    }

    const metaVendorId = verification.metadata?.vendorId;
    const metaHandle = verification.metadata?.storeHandle;
    if (
      (metaVendorId && metaVendorId.toString() !== vendorId.toString()) ||
      (metaHandle && metaHandle.toLowerCase() !== vendor.handle.toLowerCase())
    ) {
      return sendError(res, "Payment reference does not belong to this store", 403);
    }

    const claim = await claimPaymentReference({
      reference: verification.reference,
      kind: "storefront_order",
      vendorId,
      amountKobo: paidKobo,
      currency,
      channel: verification.channel || "card",
    });

    if (!claim.claimed) {
      const existingOrder = await Order.findOne({
        vendor: vendorId,
        paymentReference: verification.reference,
      });
      if (existingOrder) {
        return sendSuccess(
          res,
          {
            orderId: existingOrder._id,
            totalAmount: existingOrder.totalAmount,
            depositPaid: existingOrder.depositPaid,
            paymentMethod: existingOrder.paymentMethod,
            status: existingOrder.status,
          },
          "Order already confirmed for this payment reference",
          200
        );
      }
      return sendError(res, "This payment reference has already been used", 409);
    }

    claimedPaystackRef = verification.reference;
    depositPaid = totalAmount;
    orderStatus = "confirmed";
  }

  // 4. Find or create Customer (never overwrite existing CRM customer's name/address from unauthenticated storefront)
  let customer = await Customer.findOne({ vendor: vendorId, phone: customerPhone });
  if (!customer) {
    customer = await Customer.create({
      vendor: vendorId,
      name: customerName,
      phone: customerPhone,
      email: customerEmail,
      deliveryAddress: {
        street: deliveryAddress.street || "",
        city: deliveryAddress.city || "",
        state: deliveryAddress.state || "",
      },
    });
  }

  // 5. Create Order
  let order;
  try {
    order = await Order.create({
      vendor: vendorId,
      customer: customer._id,
      customerSnapshot: { name: customerName, phone: customerPhone, email: customerEmail },
      deliveryAddress: {
        street: deliveryAddress.street || "",
        city: deliveryAddress.city || "",
        state: deliveryAddress.state || "",
      },
      deliveryFee: deliveryFeeNum,
      items: normalizedItems,
      totalAmount,
      depositPaid,
      paymentMethod,
      paymentReference: claimedPaystackRef || "",
      discount: discountSnapshot,
      status: orderStatus,
      stockDepleted: false,
      notes,
      source: "storefront",
    });

    // 6. Deplete inventory ONLY when payment/order is confirmed (Paystack verified).
    // Pending WhatsApp / bank transfer / cash orders deplete stock once vendor confirms/marks paid.
    if (orderStatus === "confirmed") {
      try {
        await depleteInventory(order);
        order.stockDepleted = true;
        await order.save();
      } catch (stockErr) {
        await Order.findByIdAndDelete(order._id);
        if (claimedPaystackRef) await releasePaymentClaim(claimedPaystackRef);
        return sendError(
          res,
          stockErr.message ||
            "One or more items in your cart are no longer available in the requested quantity",
          400
        );
      }
    }

    // 7. Atomically increment coupon usedCount if a coupon was applied
    if (couponEval.coupon) {
      const couponFilter = {
        _id: vendorId,
        discounts: {
          $elemMatch: {
            code: couponEval.coupon.code,
            isActive: true,
            ...(couponEval.coupon.maxUses
              ? { usedCount: { $lt: couponEval.coupon.maxUses } }
              : {}),
          },
        },
      };
      await Vendor.updateOne(couponFilter, {
        $inc: { "discounts.$.usedCount": 1 },
      });
    }

    if (claimedPaystackRef) {
      await markPaymentClaimSucceeded(claimedPaystackRef);
    }
  } catch (err) {
    if (claimedPaystackRef) await releasePaymentClaim(claimedPaystackRef);
    throw err;
  }

  const addressSummary = deliveryAddress.street
    ? ` (Delivery to: ${deliveryAddress.street}, ${deliveryAddress.city})`
    : "";

  await createNotification(vendorId, {
    title: "New Storefront Order",
    message: `Order #${order._id.toString().slice(-6).toUpperCase()} received from ${customerName} via Storefront (Total: ₦${totalAmount.toLocaleString("en-NG")})${addressSummary}.`,
    type: "order_status",
    actionUrl: `/dashboard/orders/${order._id}`,
  }).catch(() => {});

  // 8. Send instant email notification to vendor
  if (vendor.email) {
    sendNewOrderNotificationEmail(vendor.email, {
      vendorName: vendor.businessName || vendor.name || "Vendor",
      orderId: order._id.toString(),
      orderNumber: order._id.toString().slice(-6).toUpperCase(),
      customerName,
      customerPhone,
      customerEmail,
      deliveryAddress: order.deliveryAddress,
      deliveryFee: deliveryFeeNum,
      items: normalizedItems,
      subtotal,
      discountAmount,
      totalAmount,
      depositPaid,
      balanceOwed: roundNaira(Math.max(0, totalAmount - depositPaid)),
      paymentMethod,
      paymentReference: claimedPaystackRef || "",
      status: order.status,
      notes,
      source: "storefront",
      isStorefront: true,
    }).catch((emailErr) => {
      console.error("❌ [Storefront Vendor Email Error]:", emailErr.message);
    });
  }

  // 9. Send customer order confirmation receipt if valid email was provided
  if (customerEmail && customerEmail.includes("@") && !customerEmail.endsWith("@tryvendra.ng")) {
    sendCustomerOrderConfirmationEmail(customerEmail, {
      storeName: vendor.businessName || "Boutique",
      vendorPhone: vendor.phone || vendor.socials?.whatsapp || "",
      orderNumber: order._id.toString().slice(-6).toUpperCase(),
      customerName,
      deliveryAddress: order.deliveryAddress,
      deliveryFee: deliveryFeeNum,
      items: normalizedItems,
      totalAmount,
      depositPaid,
      balanceOwed: roundNaira(Math.max(0, totalAmount - depositPaid)),
      paymentMethod,
      status: order.status,
    }).catch((custEmailErr) => {
      console.error("❌ [Customer Order Email Error]:", custEmailErr.message);
    });
  }

  return sendSuccess(
    res,
    {
      orderId: order._id,
      totalAmount,
      depositPaid,
      paymentMethod,
      status: order.status,
    },
    "Order placed successfully",
    201
  );
});

/* ── Helper: Normalize measurements ────────────────────────────── */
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

/* ── POST /api/storefront/:handle/custom-requests ───────────────── */
export const createStorefrontCustomRequest = asyncHandler(async (req, res) => {
  const { handle } = req.params;
  const {
    customerName,
    customerPhone,
    customerEmail = "",
    title,
    description = "",
    category = "clothing",
    measurements,
    notes = "",
  } = req.body;

  const vendor = await Vendor.findOne({ handle: handle.toLowerCase(), isActive: true });
  if (!vendor) return sendError(res, "Store not found", 404);

  const { canBeLive } = await checkStorefrontEligibility(vendor);
  if (!canBeLive) return sendError(res, "Store not found or not yet published", 404);

  const vendorId = vendor._id;
  const parsedMeasurements = normalizeMeasurements(measurements);

  // Never overwrite existing CRM customer PII or copy stored measurements onto an unauthenticated request
  let customer = await Customer.findOne({ vendor: vendorId, phone: customerPhone });
  if (!customer) {
    customer = await Customer.create({
      vendor: vendorId,
      name: customerName,
      phone: customerPhone,
      email: customerEmail,
      measurements: parsedMeasurements,
    });
  }

  const referenceImages = await uploadMultipleImages(req.files || []);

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
    measurements: parsedMeasurements,
    source: "storefront",
    notes,
    status: "inquiry",
  });

  await createNotification(vendorId, {
    title: "New Bespoke Inquiry",
    message: `Customer ${customerName} submitted a bespoke inquiry: "${title}".`,
    type: "storefront_enquiry",
    actionUrl: `/dashboard/demands/${customRequest._id}`,
  }).catch(() => {});

  const reqObj = customRequest.toObject({ flattenMaps: true });
  const quoteLink = buildCustomRequestWhatsAppLink(vendor, reqObj, "quote");

  return sendSuccess(
    res,
    { requestId: customRequest._id, whatsappLink: quoteLink },
    "Bespoke request submitted successfully",
    201
  );
});
