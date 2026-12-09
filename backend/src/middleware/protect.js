import jwt from "jsonwebtoken";
import Vendor from "../models/vendorModel.js";
import TeamMember from "../models/teamMemberModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendError } from "../utils/apiResponse.js";
import { syncVendorSubscription } from "../services/subscription.service.js";

const TOKEN_COOKIE = "access_token";

export const protect = asyncHandler(async (req, res, next) => {
  const token = req.cookies[TOKEN_COOKIE];

  if (!token) {
    return sendError(res, "Not authenticated. Please login.", 401);
  }

  const decoded = jwt.verify(token, process.env.JWT_SECRET, {
    algorithms: ["HS256"],
  });

  if (decoded.isTeamMember) {
    const member = await TeamMember.findById(decoded.userId);

    if (!member) {
      return sendError(res, "Team member account no longer exists.", 401);
    }

    if ((decoded.tv ?? 0) !== (member.tokenVersion ?? 0)) {
      return sendError(res, "Session has been revoked. Please login again.", 401);
    }

    if (!member.isActive) {
      return sendError(
        res,
        "Your team access has been deactivated. Please contact your store manager.",
        403
      );
    }

    const vendor = await Vendor.findById(decoded.vendorId || member.vendor);

    if (!vendor) {
      return sendError(res, "Store workspace no longer exists.", 401);
    }

    if (!vendor.isActive) {
      return sendError(
        res,
        "This store account has been deactivated. Please contact support.",
        403
      );
    }

    const syncedSub = await syncVendorSubscription(vendor._id);
    if (syncedSub) {
      vendor.subscriptionPlan = syncedSub.plan;
      vendor.subscriptionStatus = syncedSub.status;
    }

    const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
    if (!vendor.lastActiveAt || Date.now() - new Date(vendor.lastActiveAt).getTime() > FIFTEEN_MINUTES_MS) {
      Vendor.updateOne({ _id: vendor._id }, { $set: { lastActiveAt: new Date() } }).exec().catch(() => {});
      vendor.lastActiveAt = new Date();
    }

    req.vendor = vendor;
    req.teamMember = member;
    req.user = {
      _id: member._id,
      name: member.name,
      email: member.email,
      phone: member.phone,
      role: member.role,
      isTeamMember: true,
    };

    return next();
  }

  // Authenticate as primary Store Owner / Platform Admin
  const vendor = await Vendor.findById(decoded.id);

  if (!vendor) {
    return sendError(res, "Vendor no longer exists.", 401);
  }

  if ((decoded.tv ?? 0) !== (vendor.tokenVersion ?? 0)) {
    return sendError(res, "Session has been revoked. Please login again.", 401);
  }

  if (!vendor.isActive) {
    return sendError(
      res,
      "Your account has been deactivated. Please contact support.",
      403
    );
  }

  const syncedSub = await syncVendorSubscription(vendor._id);
  if (syncedSub) {
    vendor.subscriptionPlan = syncedSub.plan;
    vendor.subscriptionStatus = syncedSub.status;
  }

  const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
  if (!vendor.lastActiveAt || Date.now() - new Date(vendor.lastActiveAt).getTime() > FIFTEEN_MINUTES_MS) {
    Vendor.updateOne({ _id: vendor._id }, { $set: { lastActiveAt: new Date() } }).exec().catch(() => {});
    vendor.lastActiveAt = new Date();
  }

  req.vendor = vendor;
  req.user = {
    _id: vendor._id,
    name: vendor.businessName,
    email: vendor.email,
    phone: vendor.phone,
    role: vendor.role === "admin" ? "admin" : "owner",
    isTeamMember: false,
  };

  next();
});

/* ── Restrict to specific primary account roles (never grants admin to team members) ── */
export const restrictTo = (...roles) => {
  return (req, res, next) => {
    if (
      !req.user ||
      req.user.isTeamMember ||
      !roles.includes(req.user.role)
    ) {
      return sendError(
        res,
        "You do not have permission to perform this action.",
        403
      );
    }
    next();
  };
};
