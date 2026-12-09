import { PLAN_LIMITS } from "../models/subscriptionModel.js";
import TeamMember from "../models/teamMemberModel.js";
import { sendError } from "../utils/apiResponse.js";

/**
 * Reusable helper to verify whether a vendor has available active team seats.
 */
export async function checkSeatAvailability(vendor, excludeMemberId = null) {
  const plan = vendor.subscriptionPlan || "free";
  const planConfig = PLAN_LIMITS[plan] || PLAN_LIMITS.free;
  const maxSeats = planConfig.teamSeats;

  if (maxSeats <= 1) {
    return {
      allowed: false,
      message: `Your ${plan.toUpperCase()} plan does not include team seats. Upgrade to The Drape Plan (3 seats) or The Atelier Plan (10 seats) to invite team members.`,
    };
  }

  if (maxSeats !== Infinity) {
    const allowedInvites = maxSeats - 1;
    const filter = { vendor: vendor._id, isActive: true };
    if (excludeMemberId) filter._id = { $ne: excludeMemberId };

    const currentTeamCount = await TeamMember.countDocuments(filter);
    if (currentTeamCount >= allowedInvites) {
      return {
        allowed: false,
        message: `Your ${plan.toUpperCase()} plan limit of ${maxSeats} team seats has been reached (${currentTeamCount + 1}/${maxSeats} seats used). Upgrade your plan to add more staff.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Middleware to enforce subscription tier team seat limits before adding staff.
 */
export const checkTeamSeatLimit = async (req, res, next) => {
  try {
    const result = await checkSeatAvailability(req.vendor);
    if (!result.allowed) {
      return sendError(res, result.message, 403);
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Middleware to restrict route access to specific team/user roles.
 * Primary store Owner and primary platform Admin (non-team-member) bypass restrictions.
 */
export const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, "Not authenticated.", 401);
    }

    // Only primary (non-team-member) owner or platform admin bypasses role checks
    if (
      req.user.isTeamMember === false &&
      (req.user.role === "owner" || req.user.role === "admin")
    ) {
      return next();
    }

    const currentRole = req.user.role;
    if (!currentRole || !allowedRoles.includes(currentRole)) {
      return sendError(
        res,
        `Access denied. Role '${currentRole || "unknown"}' is not authorized to perform this action.`,
        403
      );
    }

    next();
  };
};
