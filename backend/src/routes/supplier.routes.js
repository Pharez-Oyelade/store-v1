import { Router } from "express";
import {
  getSuppliers,
  getSupplier,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  getSupplierSummary,
} from "../controllers/supplier.controller.js";
import { protect } from "../middleware/protect.js";
import { requireRole } from "../middleware/rbac.middleware.js";
import { checkIdempotency } from "../middleware/idempotency.middleware.js";
import {
  requireMinPlan,
  checkSupplierLimit,
} from "../middleware/subscriptionGating.middleware.js";
import {
  createSupplierValidators,
  updateSupplierValidators,
} from "../validators/supplier.validators.js";
import { validate } from "../validators/auth.validators.js";

const supplierRouter = Router();

supplierRouter.use(
  protect,
  requireRole("owner", "manager"),
  requireMinPlan("stitch", "Supplier & Material Debt Management"),
  checkIdempotency
);

supplierRouter.get("/summary", getSupplierSummary);
supplierRouter.get("/", getSuppliers);
supplierRouter.post(
  "/",
  checkSupplierLimit,
  createSupplierValidators,
  validate,
  createSupplier
);
supplierRouter.get("/:id", getSupplier);
supplierRouter.put("/:id", updateSupplierValidators, validate, updateSupplier);
supplierRouter.delete("/:id", deleteSupplier);

export default supplierRouter;
