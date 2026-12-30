import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import Vendor from "../models/vendorModel.js";
import TeamMember from "../models/teamMemberModel.js";
import Subscription from "../models/subscriptionModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import validator from "validator";
import {
  sendPasswordResetEmail,
  sendWelcomeTrialEmail,
} from "../services/email.service.js";
import { createNotification } from "../services/notification.service.js";
import { syncVendorSubscription } from "../services/subscription.service.js";
import { getPrimaryFrontendUrl } from "../utils/html.js";

const COOKIE_NAME = "access_token";

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
});

// JWT token for primary store owner / platform admin
const signTokenAndSetCookie = (res, vendor) => {
  const tokenRole = vendor.role === "admin" ? "admin" : "owner";
  const token = jwt.sign(
    {
      id: vendor._id,
      role: tokenRole,
      isTeamMember: false,
      tv: vendor.tokenVersion ?? 0,
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: process.env.JWT_EXPIRES_IN || "7d",
    }
  );

  res.cookie(COOKIE_NAME, token, cookieOptions());
  return token;
};

// JWT token for team members
const signTeamMemberTokenAndSetCookie = (res, member, vendor) => {
  const token = jwt.sign(
    {
      userId: member._id,
      vendorId: vendor._id,
      role: member.role,
      isTeamMember: true,
      tv: member.tokenVersion ?? 0,
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: process.env.JWT_EXPIRES_IN || "7d",
    }
  );

  res.cookie(COOKIE_NAME, token, cookieOptions());
  return token;
};

// AuthUser response (never escalates team members on an admin vendor to admin)
const buildAuthUserResponse = (vendor, user = null) => {
  const isTeam = Boolean(user?.isTeamMember);
  const isPlatformAdmin = !isTeam && vendor.role === "admin";

  const currentUser = user || {
    _id: vendor._id,
    name: vendor.businessName,
    email: vendor.email || null,
    phone: vendor.phone,
    role: isPlatformAdmin ? "admin" : "owner",
    isTeamMember: false,
  };

  const resolvedRole = isTeam
    ? currentUser.role
    : isPlatformAdmin
    ? "admin"
    : "owner";

  return {
    _id: vendor._id,
    businessName: vendor.businessName,
    handle: vendor.handle,
    phone: vendor.phone,
    email: vendor.email || null,
    logo: vendor.logo,
    role: resolvedRole,
    user: {
      ...currentUser,
      role: resolvedRole,
    },
    subscriptionPlan: vendor.subscriptionPlan,
    subscriptionStatus: vendor.subscriptionStatus,
    businessType: vendor.businessType || "unselected",
    lastLogin: vendor.lastLogin,
    lastActiveAt: vendor.lastActiveAt,
  };
};

/* Register -------------------------------- */
export const register = asyncHandler(async (req, res) => {
  const { businessName, handle, phone, email, password, location, businessType } = req.body;

  const cleanPhone = phone.trim();
  const altPhone = cleanPhone.startsWith("+234")
    ? `0${cleanPhone.slice(4)}`
    : cleanPhone.startsWith("0")
    ? `+234${cleanPhone.slice(1)}`
    : cleanPhone;

  const existingByPhone = await Vendor.findOne({
    $or: [{ phone: cleanPhone }, { phone: altPhone }],
  });

  if (existingByPhone) {
    return sendError(res, "A store is already registered with this phone number.", 409);
  }

  if (email) {
    const existingByEmail = await Vendor.findOne({
      email: email.toLowerCase(),
    });
    if (existingByEmail) {
      return sendError(res, "A store is already registered with this email.", 409);
    }
  }

  const existingByHandle = await Vendor.findOne({
    handle: handle.toLowerCase(),
  });
  if (existingByHandle) {
    return sendError(res, `The handle "@${handle}" is already taken. Try another.`, 409);
  }

  const trialStart = new Date();
  const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

  const vendor = await Vendor.create({
    businessName: businessName.trim(),
    handle: handle.toLowerCase().trim(),
    phone: cleanPhone,
    email: email ? email.toLowerCase().trim() : undefined,
    password,
    businessType: businessType || "ready_to_wear",
    location: location
      ? {
          state: location.state?.trim() || "",
          city: location.city?.trim() || "",
          area: location.area?.trim() || "",
        }
      : undefined,
    lastLogin: new Date(),
    lastActiveAt: new Date(),
    subscriptionPlan: "stitch",
    subscriptionStatus: "active",
  });

  try {
    await Subscription.create({
      vendor: vendor._id,
      plan: "stitch",
      status: "active",
      isTrial: true,
      trialStartDate: trialStart,
      trialEndDate: trialEnd,
      currentPeriodStart: trialStart,
      currentPeriodEnd: trialEnd,
      expiryNoticeSent: false,
    });
  } catch (subErr) {
    // Compensating rollback so registration never creates permanent untracked Stitch accounts
    await Vendor.findByIdAndDelete(vendor._id).catch(() => {});
    throw subErr;
  }

  await createNotification(vendor._id, {
    title: "14-Day Stitch Free Trial Activated",
    message:
      "Welcome to Vendra! Your 14-day free trial on The Stitch Plan is active. Enjoy up to 50 products, bespoke demands, and debt tracking.",
    type: "subscription",
    actionUrl: "/dashboard",
  }).catch(() => {});

  if (vendor.email) {
    sendWelcomeTrialEmail(vendor.email, {
      businessName: vendor.businessName,
      trialDays: 14,
    }).catch((err) => console.error("[Welcome Email Error]", err.message));
  }

  signTokenAndSetCookie(res, vendor);

  return sendSuccess(
    res,
    buildAuthUserResponse(vendor),
    "Account created successfully",
    201
  );
});

/* ---------- login ------------------- */
export const login = asyncHandler(async (req, res) => {
  const { credential, password } = req.body;

  if (!credential || !password) {
    return sendError(res, "Please provide email/phone and password.", 400);
  }

  const isEmail = validator.isEmail(credential);
  const cleanCred = credential.trim();
  const altPhoneCred = cleanCred.startsWith("+234")
    ? `0${cleanCred.slice(4)}`
    : cleanCred.startsWith("0")
    ? `+234${cleanCred.slice(1)}`
    : cleanCred;

  const query = isEmail
    ? { email: cleanCred.toLowerCase() }
    : { $or: [{ phone: cleanCred }, { phone: altPhoneCred }] };

  // 1. Check primary Store Owner (verify password BEFORE exposing deactivated status)
  const vendor = await Vendor.findOne(query).select("+password");

  if (vendor) {
    const isPasswordCorrect = await vendor.comparePassword(password);

    if (isPasswordCorrect) {
      if (!vendor.isActive) {
        return sendError(
          res,
          "Your account has been deactivated. Please contact support.",
          403
        );
      }

      const synced = await syncVendorSubscription(vendor._id);
      if (synced) {
        vendor.subscriptionPlan = synced.plan;
        vendor.subscriptionStatus = synced.status;
      }
      vendor.lastLogin = new Date();
      vendor.lastActiveAt = new Date();
      await vendor.save();
      const updatedVendor = (await Vendor.findById(vendor._id)) || vendor;

      signTokenAndSetCookie(res, updatedVendor);

      return sendSuccess(
        res,
        buildAuthUserResponse(updatedVendor),
        `Welcome back, ${updatedVendor.businessName}`
      );
    }
  }

  // 2. Check all matching Team Members (prevents cross-tenant login hijacking if email/phone overlaps)
  const teamMembers = await TeamMember.find(query)
    .select("+password")
    .populate("vendor");

  for (const teamMember of teamMembers) {
    const isPasswordCorrect = await teamMember.comparePassword(password);
    if (!isPasswordCorrect) continue;

    if (!teamMember.isActive) {
      return sendError(
        res,
        "Your team access has been deactivated. Please contact your store manager.",
        403
      );
    }

    if (!teamMember.vendor || !teamMember.vendor.isActive) {
      return sendError(
        res,
        "This store account has been deactivated. Please contact support.",
        403
      );
    }

    const synced = await syncVendorSubscription(teamMember.vendor._id);
    const freshVendor = (await Vendor.findById(teamMember.vendor._id)) || teamMember.vendor;
    if (synced) {
      freshVendor.subscriptionPlan = synced.plan;
      freshVendor.subscriptionStatus = synced.status;
    }

    teamMember.lastLogin = new Date();
    await teamMember.save();

    signTeamMemberTokenAndSetCookie(res, teamMember, freshVendor);

    const userProfile = {
      _id: teamMember._id,
      name: teamMember.name,
      email: teamMember.email,
      phone: teamMember.phone,
      role: teamMember.role,
      isTeamMember: true,
    };

    return sendSuccess(
      res,
      buildAuthUserResponse(freshVendor, userProfile),
      `Welcome back, ${teamMember.name}`
    );
  }

  return sendError(res, "Invalid credentials. Please check your details.", 401);
});

/* -------------- Logout ---------------- */
export const logout = asyncHandler(async (req, res) => {
  // Revoke current JWT server-side by bumping tokenVersion
  const token = req.cookies?.[COOKIE_NAME];
  if (token && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      });
      if (decoded.isTeamMember && decoded.userId) {
        await TeamMember.updateOne(
          { _id: decoded.userId },
          { $inc: { tokenVersion: 1 } }
        ).catch(() => {});
      } else if (decoded.id) {
        await Vendor.updateOne(
          { _id: decoded.id },
          { $inc: { tokenVersion: 1 } }
        ).catch(() => {});
      }
    } catch {
      // Token already invalid/expired; proceed to clear cookie
    }
  }

  res.cookie(COOKIE_NAME, "", {
    ...cookieOptions(),
    maxAge: 0,
  });

  return sendSuccess(res, null, "Signed out successfully");
});

/* -------------- Get Me (current vendor / user) ---------------- */
export const getMe = asyncHandler(async (req, res) => {
  await syncVendorSubscription(req.vendor._id);
  const freshVendor = (await Vendor.findById(req.vendor._id)) || req.vendor;

  return sendSuccess(
    res,
    buildAuthUserResponse(freshVendor, req.user),
    "Authenticated"
  );
});

/* -------------- Forgot Password ---------------- */
export const forgotPassword = asyncHandler(async (req, res) => {
  const { credential } = req.body;

  if (!credential) {
    return sendError(res, "Email or phone number is required", 400);
  }

  const cleanCred = credential.trim();
  const isEmail = validator.isEmail(cleanCred);
  const altPhoneCred = cleanCred.startsWith("+234")
    ? `0${cleanCred.slice(4)}`
    : cleanCred.startsWith("0")
    ? `+234${cleanCred.slice(1)}`
    : cleanCred;

  const query = isEmail
    ? { email: cleanCred.toLowerCase() }
    : { $or: [{ phone: cleanCred }, { phone: altPhoneCred }] };

  let account = await Vendor.findOne(query);
  if (!account) {
    account = await TeamMember.findOne(query);
  }

  if (account) {
    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    account.passwordResetToken = hashedToken;
    account.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000); // 60 minutes
    await account.save({ validateBeforeSave: false });

    const resetUrl = `${getPrimaryFrontendUrl()}/reset-password/${resetToken}`;

    if (account.email) {
      // Non-blocking dispatch eliminates timing side-channel
      sendPasswordResetEmail(account.email, resetUrl).catch((err) => {
        console.error("[Password Reset Email Error]", err.message);
      });
    }

    if (process.env.NODE_ENV !== "production") {
      console.log(`\n🔑 [DEV ONLY] Password Reset Token: ${resetToken}`);
      console.log(`🔗 [DEV ONLY] Reset URL: ${resetUrl}\n`);
    }
  }

  return sendSuccess(
    res,
    null,
    "If an account with that credential exists, a password reset link has been sent."
  );
});

/* -------------- Reset Password ---------------- */
export const resetPassword = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const { password } = req.body;

  if (!token || !password) {
    return sendError(res, "Reset token and new password are required", 400);
  }

  if (password.length < 8) {
    return sendError(res, "Password must be at least 8 characters", 400);
  }

  if (!/^(?=.*[a-zA-Z])(?=.*\d)/.test(password)) {
    return sendError(
      res,
      "Password must contain at least one letter and one number",
      400
    );
  }

  const hashedToken = crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");

  const vendor = await Vendor.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpires: { $gt: Date.now() },
  });

  if (vendor) {
    vendor.password = password;
    vendor.passwordResetToken = undefined;
    vendor.passwordResetExpires = undefined;
    vendor.tokenVersion = (vendor.tokenVersion ?? 0) + 1;
    await vendor.save();

    signTokenAndSetCookie(res, vendor);

    return sendSuccess(
      res,
      buildAuthUserResponse(vendor),
      "Password reset successfully. You are now signed in."
    );
  }

  const member = await TeamMember.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpires: { $gt: Date.now() },
  }).populate("vendor");

  if (member && member.vendor) {
    member.password = password;
    member.passwordResetToken = undefined;
    member.passwordResetExpires = undefined;
    member.tokenVersion = (member.tokenVersion ?? 0) + 1;
    await member.save();

    signTeamMemberTokenAndSetCookie(res, member, member.vendor);

    const userProfile = {
      _id: member._id,
      name: member.name,
      email: member.email,
      phone: member.phone,
      role: member.role,
      isTeamMember: true,
    };

    return sendSuccess(
      res,
      buildAuthUserResponse(member.vendor, userProfile),
      "Password reset successfully. You are now signed in."
    );
  }

  return sendError(res, "Invalid or expired reset token", 400);
});
