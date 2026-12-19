import { Router } from "express";
import {
  getCustomers,
  getCustomer,
  updateCustomer,
  deleteCustomer,
} from "../controllers/customer.controller.js";
import { protect } from "../middleware/protect.js";
import { requireRole } from "../middleware/rbac.middleware.js";
import { checkIdempotency } from "../middleware/idempotency.middleware.js";
import { updateCustomerValidators } from "../validators/customer.validators.js";
import { validate } from "../validators/auth.validators.js";

const customerRouter = Router();

customerRouter.use(protect, checkIdempotency);

// Tailors have read-only access to customer profiles & body measurements for bespoke demands
customerRouter.get("/", requireRole("owner", "manager", "sales", "tailor"), getCustomers);
customerRouter.get("/:id", requireRole("owner", "manager", "sales", "tailor"), getCustomer);
customerRouter.put(
  "/:id",
  requireRole("owner", "manager", "sales"),
  updateCustomerValidators,
  validate,
  updateCustomer
);
customerRouter.delete("/:id", requireRole("owner", "manager"), deleteCustomer);

export default customerRouter;
