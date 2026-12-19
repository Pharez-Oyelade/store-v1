import mongoose from "mongoose";

const idempotencySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
    },
    method: {
      type: String,
      default: "",
    },
    path: {
      type: String,
      default: "",
    },
    status: {
      type: String,
      enum: ["processing", "completed"],
      default: "processing",
    },
    statusCode: {
      type: Number,
      default: 200,
    },
    responseBody: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 86400, // 24 hours TTL
    },
  },
  {
    timestamps: false,
    versionKey: false,
  }
);

// Compound unique index prevents cross-tenant key collisions while guaranteeing per-vendor atomicity
idempotencySchema.index({ vendor: 1, key: 1 }, { unique: true });

const IdempotencyKey = mongoose.model("IdempotencyKey", idempotencySchema);

export default IdempotencyKey;
