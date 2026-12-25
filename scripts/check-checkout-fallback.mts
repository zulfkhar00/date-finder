// The checkout failure path, driven through the real route. No network: PostgREST is a fetch stub, Stripe's
// session create is replaced, and no Telegram variables are set.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CHECKOUT_UNAVAILABLE_CODE, CHECKOUT_UNAVAILABLE_COPY, isCheckoutUnavailable } from "../src/lib/checkout-unavailable.ts";

Object.assign(process.env, { SUPABASE_URL: "http://postgrest.local", SUPABASE_SECRET_KEY: "mock-key", STRIPE_SECRET_KEY: "sk_test_mock", SITE_URL: "https://noswipe.test" });
delete process.env.NOSWIPE_OPS_BOT_TOKEN;

// The open reservations the email already has.
let pending: { id: string; stripe_checkout_session_id: string; created_at: string }[] = [];
const writes: { method: string; table: string; body: Record<string, unknown> }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  assert.equal(url.hostname, "postgrest.local", `unexpected host ${url.hostname}`);
  const method = init?.method ?? "GET";
  if (method !== "GET") writes.push({ method, table: url.pathname.split("/").pop()!, body: JSON.parse(String(init?.body)) });
  const body = method === "POST" ? { id: "reservation-1" } : method === "PATCH" ? { id: "reservation-1" } : pending;
  return new Response(JSON.stringify(body), { status: method === "POST" ? 201 : 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

// "server-only" throws outside a React Server build, and that build breaks next/navigation in plain Node: stub the marker.
const require = createRequire(import.meta.url);
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as never;
const Stripe = require("stripe");
const calls: string[] = [];
let createFails = true, retrieveFails = false, expireFails = false;
const sessions = Object.getPrototypeOf(new Stripe("sk_test_mock").checkout.sessions);
sessions.create = async () => {
  calls.push("create");
  if (createFails) throw new Error("Your account cannot currently make live charges.");
  return { id: "cs_test_new", url: "https://checkout.stripe.test/new", client_secret: null };
};
sessions.retrieve = async (id: string) => {
  if (retrieveFails) throw new Error("connection reset");
  return { id, status: "open", url: "https://checkout.stripe.test/old" };
};
sessions.expire = async (id: string) => {
  if (expireFails) throw new Error("This Session is already complete.");
  calls.push(`expire:${id}`);
};

const { POST } = await import("../src/app/api/checkout/route");
async function checkout(extra: Record<string, unknown> = {}) {
  calls.length = 0;
  const log = console.error;
  console.error = () => {};
  const response = await POST(new Request("https://noswipe.test/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-vercel-ip-country": "US" },
    body: JSON.stringify({ ageConfirmed: true, termsAccepted: true, email: "someone@example.test", city: "", datingPreference: "all_genders", relationshipGoal: "meaningful", dateFrequency: "twice_monthly", ...extra })
  }));
  console.error = log;
  return { response, result: await response.json(), calls: [...calls] };
}

// Session creation itself fails.
const failed = await checkout();
assert.deepEqual(failed.calls, ["create"]);
assert.equal(failed.response.status, 502);
assert.deepEqual(failed.result, { error: CHECKOUT_UNAVAILABLE_COPY, code: CHECKOUT_UNAVAILABLE_CODE }, "no Stripe error text reaches the visitor");
assert.equal(failed.response.headers.get("cache-control"), "no-store");
assert.match(failed.result.error, /this attempt did not charge you\. If you paid earlier, don’t pay again\./);
assert.match(failed.result.error, /free starter pack/);
assert.doesNotMatch(failed.result.error, /\$|you (were|have been) charged/i);
const last = writes.at(-1)!;
assert.deepEqual([last.method, last.table, last.body.status], ["PATCH", "reservations", "expired"], "the pending row is closed");

// An earlier session that cannot be looked up: nothing new is opened.
createFails = false;
pending = [{ id: "reservation-0", stripe_checkout_session_id: "cs_test_old", created_at: new Date().toISOString() }];
retrieveFails = true;
const unknown = await checkout();
assert.deepEqual(unknown.calls, [], "no second payable session");
assert.equal(unknown.response.status, 502);
assert.equal(unknown.result.code, CHECKOUT_UNAVAILABLE_CODE);
retrieveFails = false;

// A plain retry hands the same session back; a page that did not load closes it first.
assert.deepEqual((await checkout()).calls, []);
const fresh = await checkout({ replaceSessionId: "cs_test_old" });
assert.deepEqual(fresh.calls, ["expire:cs_test_old", "create"], "closed before the new one is created");
assert.equal(fresh.result.url, "https://checkout.stripe.test/new");
expireFails = true;
const stuck = await checkout({ replaceSessionId: "cs_test_old" });
assert.deepEqual(stuck.calls, [], "could not close it, so nothing new");
assert.equal(stuck.response.status, 502);

// The payment screen while its form is not there: a way to the free pack.
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { EmbeddedPayment } = await import("../src/components/embedded-payment");
const screen = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(EmbeddedPayment, {
  payment: { mode: "embedded", sessionId: "cs_test_old", clientSecret: "cs_test_old_secret_x", publishableKey: "pk_test_x" }, onBack: () => {}, onRetry: () => {}
})));
assert.match(screen, /href="\/home#starter-pack"[^>]*>See my free starter pack</);

// The browser side: our code, and proxy errors without a body, get the free path; answers about the person do not.
assert.ok(isCheckoutUnavailable(502, CHECKOUT_UNAVAILABLE_CODE));
assert.ok(isCheckoutUnavailable(503, CHECKOUT_UNAVAILABLE_CODE));
assert.ok(isCheckoutUnavailable(504, undefined));
for (const status of [200, 400, 403, 409, 500]) assert.equal(isCheckoutUnavailable(status, undefined), false);
for (const file of ["../src/app/onboarding/flow.tsx", "../src/components/app/resume-card.tsx"]) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  assert.match(source, /isCheckoutUnavailable\(res\.status, result\.code\)/, file);
  assert.match(source, /starter-pack|FREE_PACK_HREF/, `${file} links to the starter pack`);
  assert.match(source, /onRetry=\{\(id\) => \{[^\n]*(openCheckout|open)\(id\)/, `${file}: Retry asks for a fresh session`);
  assert.match(source, /onBack=\{\(\) => \{ setLeftSession\(payment\.sessionId\)/, `${file}: the free pack is offered after Back`);
  assert.match(source, /replaceSessionId/, file);
}
assert.match(readFileSync(new URL("../src/components/app/views.tsx", import.meta.url), "utf8"), /id="starter-pack"/);
console.log("checkout fallback checks passed");
