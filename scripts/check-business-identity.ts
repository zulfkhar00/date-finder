import assert from "node:assert/strict";
import { businessFromEnv, businessIdentity } from "../src/lib/business";

// A half-filled identity must stay hidden.
assert.equal(businessIdentity({ legalName: "", addressLines: [] }), null);
assert.equal(businessIdentity({ legalName: "Example Co", addressLines: [] }), null);
assert.equal(businessIdentity({ legalName: "Example Co", addressLines: ["  "] }), null);
assert.equal(businessIdentity({ legalName: "  ", addressLines: ["1 Example Street"] }), null);
assert.deepEqual(
  businessIdentity({ legalName: " Example Co ", addressLines: [" 1 Example Street ", "", "Sampletown"] }),
  { legalName: "Example Co", addressLines: ["1 Example Street", "Sampletown"] }
);

// The values come from the deployment's environment; address lines are split on "|".
assert.equal(businessIdentity(businessFromEnv({})), null);
assert.equal(businessIdentity(businessFromEnv({ BUSINESS_LEGAL_NAME: "Example Co" })), null);
assert.equal(businessIdentity(businessFromEnv({ BUSINESS_ADDRESS: "1 Example Street|Sampletown" })), null);
assert.equal(businessIdentity(businessFromEnv({ BUSINESS_LEGAL_NAME: "Example Co", BUSINESS_ADDRESS: " | " })), null);
assert.deepEqual(
  businessIdentity(businessFromEnv({
    BUSINESS_LEGAL_NAME: " Example Co ",
    BUSINESS_ADDRESS: " 1 Example Street | Sampletown, CA 90000 ||USA "
  })),
  { legalName: "Example Co", addressLines: ["1 Example Street", "Sampletown, CA 90000", "USA"] }
);
console.log("business identity checks passed");
