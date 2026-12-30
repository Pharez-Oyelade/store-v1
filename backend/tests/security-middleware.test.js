import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { sanitizeRequest } from "../src/middleware/sanitize.middleware.js";
import { restrictTo } from "../src/middleware/protect.js";
import { requireRole } from "../src/middleware/rbac.middleware.js";
import { createCsrfMiddleware } from "../src/middleware/csrf.middleware.js";
import { verifyWebhookSignature } from "../src/services/whatsappCloudApi.service.js";

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test("sanitizeRequest strips Mongo operators from Express 5 getter-only req.query", () => {
  const req = {
    body: { email: { $ne: "" }, name: "Ada" },
    params: { id: "123" },
  };
  Object.defineProperty(req, "query", {
    get() {
      return { search: { $gt: "" }, safe: "ok" };
    },
    configurable: true,
    enumerable: true,
  });

  let nextCalled = false;
  sanitizeRequest(req, createMockRes(), () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.body.email.$ne, undefined);
  assert.equal(req.body.name, "Ada");
  assert.equal(req.query.search.$gt, undefined);
  assert.equal(req.query.safe, "ok");
});

test("restrictTo blocks admin team-member privilege escalation", () => {
  const adminOnly = restrictTo("admin");
  const ownerOnly = restrictTo("owner");

  // A team member under an admin vendor MUST NOT bypass admin or owner checks
  const escalatedTeamReq = {
    vendor: { role: "admin" },
    user: { isTeamMember: true, role: "sales" },
  };
  const res1 = createMockRes();
  let next1 = false;
  adminOnly(escalatedTeamReq, res1, () => {
    next1 = true;
  });
  assert.equal(next1, false);
  assert.equal(res1.statusCode, 403);

  const res2 = createMockRes();
  let next2 = false;
  ownerOnly(escalatedTeamReq, res2, () => {
    next2 = true;
  });
  assert.equal(next2, false);
  assert.equal(res2.statusCode, 403);

  // A real non-team-member platform admin passes
  const realAdminReq = {
    vendor: { role: "admin" },
    user: { isTeamMember: false, role: "admin" },
  };
  const res3 = createMockRes();
  let next3 = false;
  adminOnly(realAdminReq, res3, () => {
    next3 = true;
  });
  assert.equal(next3, true);
});

test("requireRole enforces manager restrictions and tailor read-only access", () => {
  const ownerOnly = requireRole("owner");
  const customerRead = requireRole("owner", "manager", "sales", "tailor");

  const managerReq = { user: { isTeamMember: true, role: "manager" } };
  const resManager = createMockRes();
  let managerNext = false;
  ownerOnly(managerReq, resManager, () => {
    managerNext = true;
  });
  assert.equal(managerNext, false);
  assert.equal(resManager.statusCode, 403);

  const tailorReq = { user: { isTeamMember: true, role: "tailor" } };
  const resTailor = createMockRes();
  let tailorNext = false;
  customerRead(tailorReq, resTailor, () => {
    tailorNext = true;
  });
  assert.equal(tailorNext, true);
});

test("CSRF middleware blocks cross-origin cookie mutations and allows valid same-origin requests", () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const csrf = createCsrfMiddleware(["https://www.tryvendra.ng"]);

    // Evil cross-origin POST with cookie -> blocked
    const evilReq = {
      method: "POST",
      originalUrl: "/api/orders",
      cookies: { access_token: "jwt-token" },
      headers: { origin: "https://evil.attacker.example" },
    };
    const resEvil = createMockRes();
    let evilNext = false;
    csrf(evilReq, resEvil, () => {
      evilNext = true;
    });
    assert.equal(evilNext, false);
    assert.equal(resEvil.statusCode, 403);

    // Valid allowed origin POST with cookie -> allowed
    const goodReq = {
      method: "POST",
      originalUrl: "/api/orders",
      cookies: { access_token: "jwt-token" },
      headers: { origin: "https://www.tryvendra.ng" },
    };
    let goodNext = false;
    csrf(goodReq, createMockRes(), () => {
      goodNext = true;
    });
    assert.equal(goodNext, true);

    // Cookie POST without Origin/Referer/X-Requested-With in prod -> blocked
    const bareReq = {
      method: "DELETE",
      originalUrl: "/api/products/123",
      cookies: { access_token: "jwt-token" },
      headers: {},
    };
    const resBare = createMockRes();
    let bareNext = false;
    csrf(bareReq, resBare, () => {
      bareNext = true;
    });
    assert.equal(bareNext, false);
    assert.equal(resBare.statusCode, 403);

    // Same-site XHR header -> allowed
    const xhrReq = {
      method: "DELETE",
      originalUrl: "/api/products/123",
      cookies: { access_token: "jwt-token" },
      headers: { "x-requested-with": "XMLHttpRequest" },
    };
    let xhrNext = false;
    csrf(xhrReq, createMockRes(), () => {
      xhrNext = true;
    });
    assert.equal(xhrNext, true);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test("WhatsApp HMAC signature verification rejects missing/forged signatures and accepts valid HMAC", () => {
  const prevSecret = process.env.WHATSAPP_APP_SECRET;
  process.env.WHATSAPP_APP_SECRET = "test_super_secret_key_12345";
  try {
    const rawBody = Buffer.from(JSON.stringify({ object: "whatsapp_business_account" }));
    const validSig =
      "sha256=" +
      crypto
        .createHmac("sha256", process.env.WHATSAPP_APP_SECRET)
        .update(rawBody)
        .digest("hex");

    assert.equal(verifyWebhookSignature(rawBody, validSig), true);
    assert.equal(verifyWebhookSignature(rawBody, undefined), false);
    assert.equal(verifyWebhookSignature(rawBody, "sha256=deadbeef"), false);
  } finally {
    if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevSecret;
  }
});
