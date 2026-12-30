import { body, param } from "express-validator";

export const createSupplierValidators = [
  body("name")
    .trim()
    .notEmpty()
    .withMessage("Supplier name is required")
    .isLength({ max: 150 })
    .withMessage("Supplier name cannot exceed 150 characters"),

  body("category")
    .optional()
    .trim()
    .isLength({ max: 80 }),

  body("email")
    .optional({ values: "falsy" })
    .trim()
    .isEmail()
    .withMessage("Please provide a valid email address"),

  body("status")
    .optional()
    .isIn(["active", "preferred", "inactive"])
    .withMessage("Invalid supplier status"),

  body("purchases")
    .optional()
    .isArray()
    .withMessage("Purchases must be an array"),

  body("purchases.*.amount")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Purchase amount must be non-negative"),

  body("purchases.*.paidAmount")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Paid amount must be non-negative"),
];

export const updateSupplierValidators = [
  param("id").isMongoId().withMessage("Invalid supplier ID"),
  body("name")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Supplier name cannot be empty")
    .isLength({ max: 150 }),
  body("email")
    .optional({ values: "falsy" })
    .trim()
    .isEmail()
    .withMessage("Please provide a valid email address"),
  body("status")
    .optional()
    .isIn(["active", "preferred", "inactive"])
    .withMessage("Invalid supplier status"),
  body("purchases")
    .optional()
    .isArray()
    .withMessage("Purchases must be an array"),
  body("purchases.*.amount")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Purchase amount must be non-negative"),
  body("purchases.*.paidAmount")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Paid amount must be non-negative"),
];
