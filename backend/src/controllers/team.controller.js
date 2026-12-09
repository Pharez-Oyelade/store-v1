import crypto from "node:crypto";
import TeamMember, { TEAM_ROLES } from "../models/teamMemberModel.js";
import { PLAN_LIMITS } from "../models/subscriptionModel.js";
import asyncHandler from "../utils/asyncHandler.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { createNotification } from "../services/notification.service.js";
import { checkSeatAvailability } from "../middleware/rbac.middleware.js";

/* ── GET /api/team ──────────────────────────────────────────────── */
export const getTeamSummary = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const plan = req.vendor.subscriptionPlan || "free";
  const planConfig = PLAN_LIMITS[plan] || PLAN_LIMITS.free;
  const maxSeats = planConfig.teamSeats;

  const members = await TeamMember.find({ vendor: vendorId }).sort({ createdAt: -1 });
  const activeStaffCount = members.filter((m) => m.isActive).length;
  const totalUsedSeats = activeStaffCount + 1; // Owner occupies 1 seat
  const availableSeats =
    maxSeats === Infinity ? Infinity : Math.max(0, maxSeats - totalUsedSeats);

  return sendSuccess(res, {
    members,
    stats: {
      plan,
      maxSeats,
      totalUsedSeats,
      activeStaffCount,
      availableSeats,
      canInvite: maxSeats > 1 && (availableSeats > 0 || maxSeats === Infinity),
    },
  });
});

/* ── POST /api/team/invite ──────────────────────────────────────── */
export const inviteTeamMember = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const { name, email, phone = "", role = "manager", password } = req.body;

  if (req.vendor.role === "admin") {
    return sendError(res, "Team members cannot be added to platform administrator accounts.", 403);
  }

  if (req.user?.isTeamMember && role === "manager") {
    return sendError(res, "Only the store owner can invite or assign managers.", 403);
  }

  if (!name || !email) {
    return sendError(res, "Name and email are required to invite a team member.", 400);
  }

  if (!TEAM_ROLES.includes(role)) {
    return sendError(res, `Invalid role. Allowed roles are: ${TEAM_ROLES.join(", ")}`, 400);
  }

  const normalizedEmail = email.toLowerCase().trim();

  // Check if member already exists in this store workspace
  const existing = await TeamMember.findOne({ vendor: vendorId, email: normalizedEmail });
  if (existing) {
    return sendError(
      res,
      `A team member with email '${normalizedEmail}' already exists in your store.`,
      409
    );
  }

  // Validate custom password if provided
  if (password) {
    if (typeof password !== "string" || password.length < 8) {
      return sendError(res, "Password must be at least 8 characters long", 400);
    }
    const hasLetter = /[a-zA-Z]/.test(password);
    const hasNumber = /[0-9]/.test(password);
    if (!hasLetter || !hasNumber) {
      return sendError(res, "Password must contain at least one letter and one number", 400);
    }
  }

  // Use provided password or generate a cryptographically secure 12-character temporary password
  const memberPassword =
    password || `Vendra#${crypto.randomBytes(4).toString("hex")}!`;

  const member = await TeamMember.create({
    vendor: vendorId,
    name: name.trim(),
    email: normalizedEmail,
    phone: phone ? phone.trim() : "",
    role,
    password: memberPassword,
    isActive: true,
  });

  await createNotification(vendorId, {
    title: "Team Member Added",
    message: `${member.name} has been added to your store workspace as ${member.role.toUpperCase()}.`,
    type: "system",
    actionUrl: "/dashboard/settings?tab=team",
  });

  return sendSuccess(
    res,
    {
      member,
      temporaryPassword: password ? undefined : memberPassword,
    },
    `Team member '${member.name}' added successfully as ${member.role}.`,
    201
  );
});

/* ── PUT /api/team/:id ──────────────────────────────────────────── */
export const updateTeamMember = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const { id } = req.params;
  const { name, phone, role, isActive, password } = req.body;

  const member = await TeamMember.findOne({ _id: id, vendor: vendorId });

  if (!member) {
    return sendError(res, "Team member not found in your store workspace.", 404);
  }

  // Prevent peer-manager takeover or unauthorized manager promotion
  if (req.user?.isTeamMember) {
    if (member.role === "manager" || role === "manager") {
      return sendError(
        res,
        "Only the store owner can modify manager accounts or assign the manager role.",
        403
      );
    }
    if (password) {
      return sendError(
        res,
        "Only the store owner can reset team member passwords.",
        403
      );
    }
  }

  // Enforce plan seat limit when reactivating a previously deactivated member
  if (isActive === true && !member.isActive) {
    const seatCheck = await checkSeatAvailability(req.vendor, member._id);
    if (!seatCheck.allowed) {
      return sendError(res, seatCheck.message, 403);
    }
  }

  if (name) member.name = name.trim();
  if (phone !== undefined) member.phone = phone.trim();
  if (role && TEAM_ROLES.includes(role)) member.role = role;
  if (typeof isActive === "boolean") {
    if (!isActive && member.isActive) {
      member.tokenVersion = (member.tokenVersion ?? 0) + 1;
    }
    member.isActive = isActive;
  }
  if (password) {
    member.password = password;
    member.tokenVersion = (member.tokenVersion ?? 0) + 1;
  }

  await member.save();

  return sendSuccess(res, member, "Team member updated successfully.");
});

/* ── DELETE /api/team/:id ───────────────────────────────────────── */
export const deleteTeamMember = asyncHandler(async (req, res) => {
  const vendorId = req.vendor._id;
  const { id } = req.params;

  const member = await TeamMember.findOneAndDelete({ _id: id, vendor: vendorId });

  if (!member) {
    return sendError(res, "Team member not found.", 404);
  }

  await createNotification(vendorId, {
    title: "Team Member Removed",
    message: `${member.name} (${member.role}) has been removed from your store workspace.`,
    type: "system",
    actionUrl: "/dashboard/settings?tab=team",
  });

  return sendSuccess(res, null, "Team member removed. Seat is now available.");
});
