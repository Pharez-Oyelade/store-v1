import { body } from "express-validator";

export const updateProfileValidators = [
  body("businessName")
    .optional()
    .isString()
    .trim()
    .notEmpty()
    .withMessage("Business name cannot be empty")
    .isLength({ max: 120 }),
  body("bio").optional().isString().isLength({ max: 1000 }),
  body("email")
    .optional({ values: "falsy" })
    .isEmail()
    .withMessage("Please provide a valid email address")
    .normalizeEmail(),
  body("businessType")
    .optional()
    .isIn(["ready_to_wear", "demand", "hybrid", "made_to_order", "unselected"])
    .withMessage("Invalid business type"),
];

export const updateStorefrontSettingsValidators = [
  body("businessType")
    .optional()
    .isIn(["ready_to_wear", "demand", "hybrid", "made_to_order", "unselected"])
    .withMessage("Invalid business type"),
  body("customCss")
    .optional()
    .isString()
    .isLength({ max: 10000 })
    .withMessage("Custom CSS cannot exceed 10,000 characters"),
  body("featuredProductIds")
    .optional()
    .isArray({ max: 20 })
    .withMessage("featuredProductIds must be an array of at most 20 items"),
  body("deliveryRates")
    .optional()
    .isArray({ max: 50 })
    .withMessage("deliveryRates must be an array"),
];

export const createDiscountValidators = [
  body("code")
    .isString()
    .trim()
    .notEmpty()
    .withMessage("Discount code is required")
    .isLength({ min: 2, max: 40 })
    .matches(/^[A-Za-z0-9_-]+$/)
    .withMessage("Discount code must be alphanumeric (letters, numbers, - or _)"),
  body("type")
    .optional()
    .isIn(["percentage", "fixed"])
    .withMessage("Discount type must be 'percentage' or 'fixed'"),
  body("value")
    .isFloat({ gt: 0 })
    .withMessage("Discount value must be greater than 0")
    .custom((val, { req }) => {
      if ((req.body.type || "percentage") === "percentage" && Number(val) > 100) {
        throw new Error("Percentage discount cannot exceed 100%");
      }
      return true;
    }),
  body("minOrderAmount")
    .optional({ values: "falsy" })
    .isFloat({ min: 0 })
    .withMessage("Minimum order amount must be non-negative"),
  body("maxUses")
    .optional({ values: "falsy" })
    .isInt({ min: 1 })
    .withMessage("Maximum uses must be at least 1"),
  body("startDate")
    .optional({ values: "falsy" })
    .isISO8601()
    .withMessage("Invalid start date"),
  body("endDate")
    .optional({ values: "falsy" })
    .isISO8601()
    .withMessage("Invalid end date")
    .custom((val, { req }) => {
      if (req.body.startDate && new Date(val) < new Date(req.body.startDate)) {
        throw new Error("End date must be after start date");
      }
      return true;
    }),
];

export const updatePayoutValidators = [
  body("bankName").isString().trim().notEmpty().withMessage("Bank name is required"),
  body("bankCode").isString().trim().notEmpty().withMessage("Bank code is required"),
  body("accountNumber")
    .isString()
    .trim()
    .matches(/^\d{10}$/)
    .withMessage("Account number must be a 10-digit NUBAN"),
];
