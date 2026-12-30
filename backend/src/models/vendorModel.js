import mongoose from "mongoose";
import validator from "validator";
import bcrypt from "bcrypt";

const vendorSchema = new mongoose.Schema(
  {
    businessName: {
      type: String,
      required: true,
      trim: true,
      minlength: [2, "Business name must be at least 2 characters"],
      maxlength: [100, "Business name cannot exceed 100 characters"],
    },

    handle: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[a-z0-9_-]+$/,
        "Handle can only contain lowercase letters, numbers, hyphens and underscores",
      ],
      minlength: [2, "Handle must be at least 2 characters"],
      maxlength: [30, "Handle cannot exceed 30 characters"],
    },

    phone: {
      type: String,
      required: [true, "Phone number is required"],
      unique: true,
      validate: {
        /*
         * Custom validator function.
         * `validator.isMobilePhone(value, "en-NG")` uses the
         * `validator` npm package to check Nigerian phone formats.
         * Returns true (valid) or false (invalid).
         */
        validator: (v) => validator.isMobilePhone(v, "en-NG"),
        message: "Please provide a valid Nigerian phone number",
      },
    },

    email: {
      type: String,
      unique: true,
      sparse: true, //unique index only applies to documents where the field exists
      lowercase: true,
      trim: true,
      validate: {
        validator: (v) => !v || validator.isEmail(v),
        message: "Please provide a valid email address",
      },
    },

    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [8, "Password must be at least 8 characters"],
      select: false, //excluded by default from all queries
    },

    role: {
      type: String,
      enum: ["vendor", "admin"],
      default: "vendor",
    },

    /* ── Profile ──────────────────────────────────────── */
    logo: {
      url: { type: String, default: "" },
      publicId: { type: String, default: "" },
    },

    bio: {
      type: String,
      maxlength: [500, "Bio cannot exceed 500 characters"],
      default: "",
    },

    location: {
      state: { type: String, default: "" },
      city: { type: String, default: "" },
      area: { type: String, default: "" },
    },

    socials: {
      instagram: { type: String, default: "" },
      whatsapp: { type: String, default: "" },
    },

    /* ── Status ───────────────────────────────────────── */
    isActive: {
      type: Boolean,
      default: true,
    },

    lastLogin: {
      type: Date,
      default: null,
    },

    lastActiveAt: {
      type: Date,
      default: null,
    },

    /* ── Subscription (populated later) ──────────────── */
    subscriptionPlan: {
      type: String,
      enum: ["free", "stitch", "drape", "atelier", "maison"],
      default: "free",
    },

    subscriptionStatus: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },

    /* ── Business & Storefront Type ────────────────────── */
    businessType: {
      type: String,
      enum: ["unselected", "ready_to_wear", "made_to_order", "demand", "hybrid"],
      default: "unselected",
    },

    category: {
      type: String,
      default: "fashion",
    },

    /* ── Storefront Settings ────────────────────────────── */
    storefrontSettings: {
      isPublished: { type: Boolean, default: false },
      themeColor: { type: String, default: "#E2A03F" },
      accentColor: { type: String, default: "#E11D48" },
      bannerImage: {
        url: { type: String, default: "" },
        publicId: { type: String, default: "" },
      },
      bannerHeadline: { type: String, default: "" },
      bannerText: { type: String, default: "" },
      customDomain: {
        type: String,
        default: "",
        lowercase: true,
        trim: true,
      },
      customDomainStatus: {
        type: String,
        enum: ["none", "pending", "active", "error"],
        default: "none",
      },
      customDomainVerifiedAt: {
        type: Date,
        default: null,
      },
      customDomainError: {
        type: String,
        default: "",
      },
      customCss: { type: String, default: "" },
      announcementText: { type: String, default: "" },
      announcementActive: { type: Boolean, default: true },
      whatsappFabEnabled: { type: Boolean, default: true },
      featuredProductIds: [
        { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
      ],
      deliveryRates: [
        {
          state: { type: String, required: true, trim: true },
          fee: { type: Number, required: true, min: 0 },
          areas: [{ type: String, trim: true }],
        },
      ],
    },

    /* ── Promotional Campaigns & Discounts ───────────────── */
    discounts: [
      {
        code: { type: String, uppercase: true, trim: true, required: true },
        type: {
          type: String,
          enum: ["percentage", "fixed"],
          default: "percentage",
        },
        value: { type: Number, required: true, min: 0 },
        minOrderAmount: { type: Number, default: 0, min: 0 },
        maxUses: { type: Number, default: null },
        usedCount: { type: Number, default: 0 },
        startDate: { type: Date, default: Date.now },
        endDate: { type: Date, default: null },
        isActive: { type: Boolean, default: true },
        showInAnnouncementBar: { type: Boolean, default: false },
      },
    ],

    /* ── Social Messaging Templates ─────────────────────── */
    socialMessaging: {
      orderConfirmedTemplate: {
        type: String,
        default: "Hi {customerName}, your order with {businessName} is confirmed! Total: ₦{totalAmount}. Balance: ₦{balanceOwed}.",
      },
      orderDispatchedTemplate: {
        type: String,
        default: "Hi {customerName}, your order is out for delivery! Track code: {trackingCode}.",
      },
      orderCompletedTemplate: {
        type: String,
        default: "Thank you for shopping with {businessName}, {customerName}! We'd love your feedback.",
      },
    },

    /* ── WhatsApp Bot Settings ─────────────────────────── */
    whatsappBotSettings: {
      enabled: { type: Boolean, default: true },
      autoSendCustomerReceipt: { type: Boolean, default: true },
      customGreeting: {
        type: String,
        maxlength: [300, "Custom greeting cannot exceed 300 characters"],
        default: "",
      },
    },

    /* ── Payout & Settlement Account ────────────────────────── */
    payoutAccount: {
      bankName: { type: String, default: "" },
      bankCode: { type: String, default: "" },
      accountNumber: { type: String, default: "" },
      accountName: { type: String, default: "" },
      paystackSubaccountCode: { type: String, default: "" },
      isVerified: { type: Boolean, default: false },
    },

    /* ── Token Revocation & Password Reset ─────────────────── */
    tokenVersion: {
      type: Number,
      default: 0,
    },

    passwordResetToken: {
      type: String,
      select: false, // Never returned in queries
    },

    passwordResetExpires: {
      type: Date,
      select: false,
    },
  },
  {
    timestamps: true, //auto add createdAt and updatedAt
  },
);

/* ── Indexes ────────────────────────────────────────────────── */
vendorSchema.index({ "location.state": 1, "location.city": 1 });
vendorSchema.index(
  { "storefrontSettings.customDomain": 1 },
  {
    unique: true,
    partialFilterExpression: {
      "storefrontSettings.customDomain": { $type: "string", $gt: "" },
    },
  }
);
vendorSchema.index({ "socials.whatsapp": 1 });

/* ── Pre-save Hook: Hash Password ───────────────────────────── */
vendorSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  //prevent re-hashing an already hashed password when other fields are updated unless password modified

  this.password = await bcrypt.hash(this.password, 12);
});

/* ── Instance Method: Compare Password ─────────────────────── */
vendorSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

/* ── toJSON Transform: Remove Sensitive Fields ──────────────── */
vendorSchema.set("toJSON", {
  transform: function (doc, ret) {
    /*
     * This runs whenever .toJSON() is called (which happens
     * automatically when you JSON.stringify() a document,
     * which Express does for res.json()).
     *
     * We delete sensitive fields to ensure they're never
     * accidentally included in API responses.
     */
    delete ret.password;
    delete ret.__v; // Mongoose internal version field
    return ret;
  },
});

const Vendor = mongoose.model("Vendor", vendorSchema);

export default Vendor;
