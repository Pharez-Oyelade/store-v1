/**
 * Validates critical environment variables at startup.
 * Fails fast with clear error logging if mandatory secrets or unsafe configs are detected.
 */
export function validateEnv() {
  const required = ["MONGODB_URI", "JWT_SECRET"];
  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    console.error(`\n❌ [FATAL] Missing required environment variables: ${missing.join(", ")}`);
    console.error("Please configure these in your .env file or server environment before starting Vendra.\n");
    process.exit(1);
  }

  const isProd = process.env.NODE_ENV === "production";

  if (isProd && process.env.JWT_SECRET.length < 32) {
    console.error("\n❌ [FATAL] JWT_SECRET must be at least 32 characters in production.\n");
    process.exit(1);
  }

  if (isProd && (process.env.FRONTEND_URL || "").split(",").some((o) => o.trim() === "*")) {
    console.error("\n❌ [FATAL] Wildcard '*' is forbidden in FRONTEND_URL when credentials are enabled.\n");
    process.exit(1);
  }

  const recommended = [
    "PAYSTACK_SECRET_KEY",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
    "RESEND_API_KEY",
    "WHATSAPP_APP_SECRET",
  ];
  const missingRecommended = recommended.filter((key) => !process.env[key]);

  if (missingRecommended.length > 0 && isProd) {
    console.warn(`⚠️ [WARN] Missing recommended production environment variables: ${missingRecommended.join(", ")}`);
  }
}

export default validateEnv;
