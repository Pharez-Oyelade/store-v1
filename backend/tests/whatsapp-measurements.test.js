import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Customer from "../src/models/customerModel.js";
import CustomRequest from "../src/models/customRequestModel.js";
import {
  executeFunctionCall,
  normalizeMeasurements,
} from "../src/services/whatsappBot.service.js";
import {
  SYSTEM_INSTRUCTION,
  WHATSAPP_TOOLS,
} from "../src/services/whatsappNlu.service.js";

function makeChain(result) {
  const chain = {
    select() {
      return chain;
    },
    sort() {
      return chain;
    },
    limit() {
      return chain;
    },
    lean: async () => result,
  };
  return chain;
}

test("WhatsApp NLU declares get_customer_measurements tool and measurement rules", () => {
  const declarations = WHATSAPP_TOOLS[0]?.functionDeclarations || [];
  const measurementTool = declarations.find((d) => d.name === "get_customer_measurements");
  const customerTool = declarations.find((d) => d.name === "lookup_customer");

  assert.ok(measurementTool, "get_customer_measurements tool should be declared");
  assert.deepEqual(measurementTool.parameters.required, ["query"]);
  assert.ok(
    customerTool?.description.toLowerCase().includes("measurement"),
    "lookup_customer description should mention measurements"
  );
  assert.ok(
    SYSTEM_INSTRUCTION.includes("get_customer_measurements"),
    "SYSTEM_INSTRUCTION should reference get_customer_measurements"
  );
});

test("normalizeMeasurements handles Map, plain objects, JSON strings, and filters blanks", () => {
  assert.deepEqual(normalizeMeasurements(null), {});
  assert.deepEqual(normalizeMeasurements(undefined), {});

  const map = new Map([
    ["Chest", " 40 "],
    ["Waist", "32"],
    ["Empty", "   "],
  ]);
  assert.deepEqual(normalizeMeasurements(map), { Chest: "40", Waist: "32" });

  assert.deepEqual(
    normalizeMeasurements({ Bust: "38", Hip: "42", _id: "ignore", $internal: "ignore", Blank: "" }),
    { Bust: "38", Hip: "42" }
  );

  assert.deepEqual(
    normalizeMeasurements(JSON.stringify({ Sleeve: "24", Shoulder: "17" })),
    { Sleeve: "24", Shoulder: "17" }
  );
});

test("lookup_customer returns customer profile measurements and normalizes Nigerian phone queries", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  const capturedFilters = [];

  const origCustomerFind = Customer.find;
  Customer.find = (filter) => {
    capturedFilters.push(filter);
    return makeChain([
      {
        _id: customerId,
        name: "Amaka Eze",
        phone: "2348012345678",
        email: "amaka@example.com",
        ltv: 150000,
        orderCount: 3,
        measurements: { Chest: "38", Waist: "30", Length: "58" },
      },
    ]);
  };

  try {
    const raw = await executeFunctionCall(
      { name: "lookup_customer", args: { query: "08012345678" } },
      vendorId
    );
    const parsed = JSON.parse(raw);

    assert.equal(parsed.found, 1);
    assert.equal(parsed.customers[0].name, "Amaka Eze");
    assert.equal(parsed.customers[0].hasMeasurements, true);
    assert.deepEqual(parsed.customers[0].measurements, {
      Chest: "38",
      Waist: "30",
      Length: "58",
    });

    assert.equal(String(capturedFilters[0].vendor), String(vendorId));
    assert.equal(capturedFilters[0].phone.$regex, "8012345678");
  } finally {
    Customer.find = origCustomerFind;
  }
});

test("get_customer_measurements returns both profile measurements and recent bespoke request snapshots", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  const reqWithMeasurementsId = new mongoose.Types.ObjectId();
  const reqWithoutMeasurementsId = new mongoose.Types.ObjectId();

  const capturedCustomerFilters = [];
  const capturedRequestFilters = [];

  const origCustomerFind = Customer.find;
  const origRequestFind = CustomRequest.find;

  Customer.find = (filter) => {
    capturedCustomerFilters.push(filter);
    return makeChain([
      {
        _id: customerId,
        name: "Tunde Bakare",
        phone: "08098765432",
        email: "tunde@example.com",
        measurements: new Map([
          ["Chest", "42"],
          ["Waist", "34"],
        ]),
      },
    ]);
  };

  CustomRequest.find = (filter) => {
    capturedRequestFilters.push(filter);
    return makeChain([
      {
        _id: reqWithMeasurementsId,
        customer: customerId,
        customerSnapshot: { name: "Tunde Bakare", phone: "08098765432" },
        title: "Navy Senator Set",
        status: "in_progress",
        measurements: { Chest: "42", Waist: "34", Sleeve: "25", TrouserLength: "41" },
        createdAt: new Date("2026-10-15T10:00:00Z"),
      },
      {
        _id: reqWithoutMeasurementsId,
        customer: customerId,
        customerSnapshot: { name: "Tunde Bakare", phone: "08098765432" },
        title: "Cap Matching",
        status: "quoted",
        measurements: {},
        createdAt: new Date("2026-10-10T10:00:00Z"),
      },
    ]);
  };

  try {
    const raw = await executeFunctionCall(
      { name: "get_customer_measurements", args: { query: "Tunde" } },
      vendorId
    );
    const parsed = JSON.parse(raw);

    assert.equal(parsed.found, 1);
    const cust = parsed.customers[0];
    assert.equal(cust.name, "Tunde Bakare");
    assert.equal(cust.hasProfileMeasurements, true);
    assert.equal(cust.hasAnyMeasurements, true);
    assert.deepEqual(cust.profileMeasurements, { Chest: "42", Waist: "34" });
    assert.equal(cust.recentBespokeRequests.length, 1);
    assert.equal(cust.recentBespokeRequests[0].title, "Navy Senator Set");
    assert.deepEqual(cust.recentBespokeRequests[0].measurements, {
      Chest: "42",
      Waist: "34",
      Sleeve: "25",
      TrouserLength: "41",
    });

    // Verify vendor isolation and cancelled exclusion
    assert.equal(String(capturedCustomerFilters[0].vendor), String(vendorId));
    assert.equal(String(capturedRequestFilters[0].vendor), String(vendorId));
    assert.deepEqual(capturedRequestFilters[0].status, { $ne: "cancelled" });
  } finally {
    Customer.find = origCustomerFind;
    CustomRequest.find = origRequestFind;
  }
});

test("get_customer_measurements reports hasAnyMeasurements=false when customer has no saved measurements", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();

  const origCustomerFind = Customer.find;
  const origRequestFind = CustomRequest.find;

  Customer.find = () =>
    makeChain([
      {
        _id: customerId,
        name: "Chidi Okafor",
        phone: "08123456789",
        measurements: {},
      },
    ]);
  CustomRequest.find = () => makeChain([]);

  try {
    const raw = await executeFunctionCall(
      { name: "get_customer_measurements", args: { query: "Chidi" } },
      vendorId
    );
    const parsed = JSON.parse(raw);

    assert.equal(parsed.found, 1);
    assert.equal(parsed.customers[0].hasProfileMeasurements, false);
    assert.equal(parsed.customers[0].hasAnyMeasurements, false);
    assert.deepEqual(parsed.customers[0].profileMeasurements, {});
    assert.deepEqual(parsed.customers[0].recentBespokeRequests, []);
  } finally {
    Customer.find = origCustomerFind;
    CustomRequest.find = origRequestFind;
  }
});

test("get_customer_measurements falls back to CustomRequest snapshots when no Customer profile matches", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const reqId = new mongoose.Types.ObjectId();

  const origCustomerFind = Customer.find;
  const origRequestFind = CustomRequest.find;

  Customer.find = () => makeChain([]);
  CustomRequest.find = () =>
    makeChain([
      {
        _id: reqId,
        customerSnapshot: { name: "Ngozi Adeyemi", phone: "08055551234" },
        title: "Gold Asoebi Gown",
        status: "fitting",
        measurements: { Bust: "36", Waist: "28", Hip: "40", FullLength: "60" },
        createdAt: new Date("2026-11-01T09:00:00Z"),
      },
    ]);

  try {
    const raw = await executeFunctionCall(
      { name: "get_customer_measurements", args: { query: "Ngozi" } },
      vendorId
    );
    const parsed = JSON.parse(raw);

    assert.equal(parsed.found, 1);
    assert.equal(parsed.customers[0].customerId, null);
    assert.equal(parsed.customers[0].name, "Ngozi Adeyemi");
    assert.equal(parsed.customers[0].hasProfileMeasurements, false);
    assert.equal(parsed.customers[0].hasAnyMeasurements, true);
    assert.equal(parsed.customers[0].recentBespokeRequests.length, 1);
    assert.deepEqual(parsed.customers[0].recentBespokeRequests[0].measurements, {
      Bust: "36",
      Waist: "28",
      Hip: "40",
      FullLength: "60",
    });
  } finally {
    Customer.find = origCustomerFind;
    CustomRequest.find = origRequestFind;
  }
});

test("get_customer_measurements handles empty query and unmatched queries cleanly", async () => {
  const vendorId = new mongoose.Types.ObjectId();
  const origCustomerFind = Customer.find;
  const origRequestFind = CustomRequest.find;

  Customer.find = () => makeChain([]);
  CustomRequest.find = () => makeChain([]);

  try {
    const emptyParsed = JSON.parse(
      await executeFunctionCall(
        { name: "get_customer_measurements", args: { query: "   " } },
        vendorId
      )
    );
    assert.equal(emptyParsed.found, 0);

    const missingParsed = JSON.parse(
      await executeFunctionCall(
        { name: "get_customer_measurements", args: { query: "Nonexistent Person" } },
        vendorId
      )
    );
    assert.equal(missingParsed.found, 0);
    assert.match(missingParsed.message, /No customer or bespoke request matching/i);
  } finally {
    Customer.find = origCustomerFind;
    CustomRequest.find = origRequestFind;
  }
});
