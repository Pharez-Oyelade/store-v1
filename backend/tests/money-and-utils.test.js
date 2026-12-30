import test from "node:test";
import assert from "node:assert/strict";
import { roundNaira, toKobo, fromKobo } from "../src/utils/money.js";
import {
  escapeHtml,
  escapeCsvCell,
  getPrimaryFrontendUrl,
  sanitizeCloudinaryUrl,
} from "../src/utils/html.js";
import { parsePagination, buildPaginationMeta } from "../src/utils/pagination.js";
import { buildDynamicWhatsAppLink } from "../src/services/whatsapp.service.js";

test("money utilities handle kobo conversion and rounding accurately", () => {
  assert.equal(roundNaira(1499.996), 1500);
  assert.equal(roundNaira(10.005), 10.01);
  assert.equal(roundNaira("not-a-number"), 0);
  assert.equal(toKobo(14900), 1490000);
  assert.equal(toKobo(19.99), 1999);
  assert.equal(fromKobo(1490000), 14900);
  assert.equal(fromKobo(1999), 19.99);
});

test("escapeHtml neutralizes XSS vectors", () => {
  const dirty = `<script>alert("xss")</script>&'test'`;
  const clean = escapeHtml(dirty);
  assert.equal(
    clean,
    "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;test&#39;"
  );
  assert.equal(escapeHtml(null), "");
});

test("escapeCsvCell neutralizes spreadsheet formula injection", () => {
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell("+SUM(A1:A2)"), "'+SUM(A1:A2)");
  assert.equal(escapeCsvCell("-2+3"), "'-2+3");
  assert.equal(escapeCsvCell("@evil"), "'@evil");
  assert.equal(escapeCsvCell('Hello, "Vendra"'), `"Hello, ""Vendra"""`);
});

test("getPrimaryFrontendUrl parses comma-separated FRONTEND_URL cleanly", () => {
  const prev = process.env.FRONTEND_URL;
  try {
    process.env.FRONTEND_URL = "https://www.tryvendra.ng/ , https://staging.tryvendra.ng";
    assert.equal(getPrimaryFrontendUrl(), "https://www.tryvendra.ng");
  } finally {
    if (prev === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = prev;
  }
});

test("sanitizeCloudinaryUrl allows only HTTPS Cloudinary images", () => {
  assert.equal(
    sanitizeCloudinaryUrl("https://res.cloudinary.com/demo/image/upload/v1/logo.png"),
    "https://res.cloudinary.com/demo/image/upload/v1/logo.png"
  );
  assert.equal(sanitizeCloudinaryUrl("http://169.254.169.254/latest/meta-data/"), "");
  assert.equal(sanitizeCloudinaryUrl("https://evil.example.com/logo.png"), "");
  assert.equal(sanitizeCloudinaryUrl("javascript:alert(1)"), "");
});

test("parsePagination and buildPaginationMeta clamp invalid/negative inputs", () => {
  const p1 = parsePagination({ page: "-5", limit: "999" }, { defaultLimit: 20, maxLimit: 100 });
  assert.equal(p1.page, 1);
  assert.equal(p1.limit, 100);
  assert.equal(p1.skip, 0);

  const p2 = parsePagination({ page: "3", limit: "15" });
  assert.equal(p2.page, 3);
  assert.equal(p2.limit, 15);
  assert.equal(p2.skip, 30);

  const meta = buildPaginationMeta(47, 2, 15);
  assert.equal(meta.total, 47);
  assert.equal(meta.totalPages, 4);
  assert.equal(meta.hasNextPage, true);
  assert.equal(meta.hasPrevPage, true);
});

test("WhatsApp dynamic link strips spaces and leading 0 cleanly", async () => {
  const url = await buildDynamicWhatsAppLink(
    { businessName: "Amina Atelier", subscriptionPlan: "free" },
    {
      _id: "65f1234567890abcdef12345",
      customerSnapshot: { name: "Ada", phone: " 0803 123 4567 " },
      totalAmount: 25000,
      balanceOwed: 5000,
      items: [{ productName: "Silk Dress", variantLabel: "M", quantity: 1, price: 25000 }],
    },
    "confirmed"
  );
  assert.ok(url.startsWith("https://wa.me/2348031234567?text="), `Unexpected URL: ${url}`);
});
