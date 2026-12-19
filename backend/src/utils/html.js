/**
 * Shared HTML escaping, CSV formula neutralization, and primary frontend URL helpers.
 */

export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escapes a value for RFC-4180 CSV and neutralizes spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or CR).
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Safely returns the first canonical origin from comma-separated FRONTEND_URL.
 */
export function getPrimaryFrontendUrl() {
  const raw = process.env.FRONTEND_URL || "http://localhost:3000";
  const first = raw
    .split(",")
    .map((url) => url.trim().replace(/\/$/, ""))
    .find(Boolean);
  return first || "http://localhost:3000";
}

/**
 * Returns an allowlisted https Cloudinary URL or empty string to prevent SSRF/XSS in templates.
 */
export function sanitizeCloudinaryUrl(url) {
  if (!url || typeof url !== "string") return "";
  try {
    const parsed = new URL(url.trim());
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "res.cloudinary.com" ||
        parsed.hostname.endsWith(".cloudinary.com"))
    ) {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}
