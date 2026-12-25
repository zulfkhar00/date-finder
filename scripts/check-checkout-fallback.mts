// The checkout failure path, driven through the real route. No network: PostgREST is a fetch stub, Stripe's
// session create is replaced, and no Telegram variables are set.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CHECKOUT_UNAVAILABLE_CODE, CHECKOUT_UNAVAILABLE_COPY, isCheckoutUnavailable } from "../src/lib/checkout-unavailable.ts";

Object.assign(process.env, { SUPABASE_URL: "http://postgrest.local", SUPABASE_SECRET_KEY: "mock-key", STRIPE_SECRET_KEY: "sk_test_mock", SITE_URL: "https://noswipe.test" });
delete process.env.NOSWIPE_OPS_BOT_TOKEN;

const writes: { method: string; table: string; body: Record<string, unknown> }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  assert.equal(url.hostname, "postgrest.local", `unexpected host ${url.hostname}`);
  const method = init?.method ?? "GET";
  if (method !== "GET") writes.push({ method, table: url.pathname.split("/").pop()!, body: JSON.parse(String(init?.body)) });
  const body = method === "POST" ? { id: "reservation-1" } : [];
  return new Response(JSON.stringify(body), { status: method === "POST" ? 201 : 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

// "server-only" throws outside a React Server build, and that build breaks next/navigation in plain Node: stub the marker.
const require = createRequire(import.meta.url);
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as never;
const Stripe = require("stripe");
let attempts = 0;
Object.getPrototypeOf(new Stripe("sk_test_mock").checkout.sessions).create = async () => {
  attempts += 1;
  throw new Error("Your account cannot currently make live charges.");
};

const { POST } = await import("../src/app/api/checkout/route");
const log = console.error;
console.error = () => {};
const response = await POST(new Request("https://noswipe.test/api/checkout", {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-vercel-ip-country": "US" },
  body: JSON.stringify({ ageConfirmed: true, termsAccepted: true, email: "someone@example.test", city: "", datingPreference: "all_genders", relationshipGoal: "meaningful", dateFrequency: "twice_monthly" })
}));
console.error = log;
const result = await response.json();

assert.equal(attempts, 1, "the route reached Stripe");
assert.equal(response.status, 502);
assert.deepEqual(result, { error: CHECKOUT_UNAVAILABLE_COPY, code: CHECKOUT_UNAVAILABLE_CODE }, "no Stripe error text reaches the visitor");
assert.equal(response.headers.get("cache-control"), "no-store");
assert.match(result.error, /did not charge you/);
assert.match(result.error, /free starter pack/);
assert.doesNotMatch(result.error, /\$|you (were|have been) charged/i);
const last = writes.at(-1)!;
assert.deepEqual([last.method, last.table, last.body.status], ["PATCH", "reservations", "expired"], "the pending row is closed");

// The browser side: our code, and proxy errors without a body, get the free path; answers about the person do not.
assert.ok(isCheckoutUnavailable(502, CHECKOUT_UNAVAILABLE_CODE));
assert.ok(isCheckoutUnavailable(503, CHECKOUT_UNAVAILABLE_CODE));
assert.ok(isCheckoutUnavailable(504, undefined));
for (const status of [200, 400, 403, 409, 500]) assert.equal(isCheckoutUnavailable(status, undefined), false);
for (const file of ["../src/app/onboarding/flow.tsx", "../src/components/app/resume-card.tsx"]) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  assert.match(source, /isCheckoutUnavailable\(res\.status, result\.code\)/, file);
  assert.match(source, /starter-pack/, `${file} links to the starter pack`);
}
assert.match(readFileSync(new URL("../src/components/app/views.tsx", import.meta.url), "utf8"), /id="starter-pack"/);
console.log("checkout fallback checks passed");
