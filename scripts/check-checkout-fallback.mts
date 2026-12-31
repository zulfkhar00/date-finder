// The checkout failure path, driven through the real route. No network: PostgREST is a fetch stub, Stripe's
// session create is replaced, and no Telegram variables are set.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CHECKOUT_UNAVAILABLE_CODE, CHECKOUT_UNAVAILABLE_COPY, isCheckoutUnavailable } from "../src/lib/checkout-unavailable.ts";

Object.assign(process.env, { SUPABASE_URL: "http://postgrest.local", SUPABASE_SECRET_KEY: "mock-key", STRIPE_SECRET_KEY: "sk_test_mock", SITE_URL: "https://noswipe.test" });
delete process.env.NOSWIPE_OPS_BOT_TOKEN;

// An in-memory reservations table that honours the filters, order and limit the route asks for.
type Row = Record<string, string | null> & { id: string; created_at: string; status: string; email: string };
let table: Row[] = [];
let seq = 0;
const writes: { method: string; table: string; body: Record<string, unknown> }[] = [];
const row = (status: string, session: string, ageMs = 60_000, email = "someone@example.test"): Row =>
  ({ id: `reservation-${++seq}`, created_at: new Date(Date.now() - ageMs).toISOString(), status, email, stripe_checkout_session_id: session });

function matches(r: Row, column: string, filter: string): boolean {
  const value = r[column] ?? null;
  if (filter === "not.is.null") return value !== null;
  const [op, ...rest] = filter.split(".");
  const arg = rest.join(".");
  if (op === "eq") return String(value) === arg;
  if (op === "gte") return String(value) >= arg;
  if (op === "in") return arg.slice(1, -1).split(",").map((v) => v.replaceAll('"', "")).includes(String(value));
  throw new Error(`fake database: unsupported filter ${column}=${filter}`);
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  assert.equal(url.hostname, "postgrest.local", `unexpected host ${url.hostname}`);
  const method = init?.method ?? "GET";
  const name = url.pathname.split("/").pop()!;
  const body = method === "GET" ? {} : JSON.parse(String(init?.body));
  if (method !== "GET") writes.push({ method, table: name, body });
  let out: Row[] = [];
  if (name === "reservations") {
    const filters = [...url.searchParams].filter(([key]) => !["select", "order", "limit", "offset", "columns"].includes(key));
    if (method === "POST") {
      out = [{ stripe_checkout_session_id: null, ...body, id: `reservation-${++seq}`, created_at: new Date().toISOString() }];
      table.push(out[0]);
    } else {
      out = table.filter((r) => filters.every(([column, filter]) => matches(r, column, filter)));
      if (method === "PATCH") out.forEach((r) => Object.assign(r, body));
      const order = (url.searchParams.get("order") ?? "").split(",").filter(Boolean).map((part) => part.split("."));
      out = [...out].sort((x, y) => {
        for (const [column, direction] of order) {
          const d = String(x[column]).localeCompare(String(y[column]));
          if (d) return direction === "desc" ? -d : d;
        }
        return 0;
      }).slice(0, Number(url.searchParams.get("limit") ?? 1000));
    }
  }
  const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
  const status = single && out.length !== 1 ? 406 : method === "POST" ? 201 : 200;
  const payload = !single ? out : out.length === 1 ? out[0] : { code: "PGRST116", details: "The result contains 0 rows", message: "no single row" };
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

// "server-only" throws outside a React Server build, and that build breaks next/navigation in plain Node: stub the marker.
const require = createRequire(import.meta.url);
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as never;
const Stripe = require("stripe");
const calls: string[] = [];
let createError: Error = new Error("connection reset by peer");
let createFails = true, retrieveFails = false, expireFails = false;
let duringCreate = () => {};
let made = 0;
const atStripe: Record<string, { status: string; payment_status?: string }> = {};
const sessions = Object.getPrototypeOf(new Stripe("sk_test_mock").checkout.sessions);
sessions.create = async () => {
  calls.push("create");
  if (createFails) throw createError;
  duringCreate();
  const id = `cs_test_new${++made}`;
  return { id, url: `https://checkout.stripe.test/${id}`, client_secret: null };
};
sessions.retrieve = async (id: string) => {
  if (retrieveFails) throw new Error("connection reset");
  return { id, status: "open", url: `https://checkout.stripe.test/${id}`, ...atStripe[id] };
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

// Charges paused by Stripe: a plain answer, the reservation stays on the list, nobody is marked as paid.
createError = Object.assign(new Error("Your account cannot currently make live charges."), { type: "StripeInvalidRequestError" });
table = [];
writes.length = 0;
const paused = await checkout();
assert.equal(paused.response.status, 200);
assert.deepEqual(paused.result, { paused: true }, "no session, no Stripe text");
assert.equal(paused.response.headers.get("cache-control"), "no-store");
assert.deepEqual(table.map((r) => [r.email, r.status, r.last_payment_error]), [["someone@example.test", "expired", "charges_paused"]]);
assert.ok(!writes.some((w) => w.body.status === "paid" || w.table === "finalize_reservation" || "queue_position" in w.body));
// Trying again asks Stripe again, and works by itself once charges are allowed.
assert.deepEqual((await checkout()).calls, ["create"]);
createFails = false;
const back = await checkout();
assert.equal(back.response.status, 200);
assert.equal(back.result.paused, undefined);
assert.ok(back.result.url);
made = 0;

// An earlier session that cannot be looked up: nothing new is opened.
createFails = false;
table = [row("pending", "cs_test_old")];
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
assert.equal(fresh.result.url, "https://checkout.stripe.test/cs_test_new1");
table = [row("pending", "cs_test_old")];
expireFails = true;
const stuck = await checkout({ replaceSessionId: "cs_test_old" });
assert.deepEqual(stuck.calls, [], "could not close it, so nothing new");
assert.equal(stuck.response.status, 502);

expireFails = false;

// Paid in one tab, webhook done, then Continue in another: no second purchase.
table = [row("paid", "cs_test_done", 3 * 86_400_000)];
const again = await checkout();
assert.equal(again.response.status, 409);
assert.deepEqual(again.calls, []);
// A refunded reservation, or somebody else's paid one, does not stop a purchase.
table = [row("refunded", "cs_test_back"), row("paid", "cs_test_other", 60_000, "other@example.test")];
const rebuy = await checkout();
assert.equal(rebuy.response.status, 200);
assert.deepEqual(rebuy.calls, ["create"]);

// A newer open session and an older one that is paid with its webhook still on the way.
table = [row("pending", "cs_test_late", 3_600_000), row("pending", "cs_test_newer")];
atStripe.cs_test_late = { status: "complete", payment_status: "paid" };
const late = await checkout();
assert.equal(late.response.status, 409);
assert.deepEqual(late.calls, []);

// Two first requests at once: one session, and one of them gets it.
table = [];
const both = await Promise.all([checkout(), checkout()]);
assert.deepEqual(both.map((x) => x.response.status).sort(), [200, 502]);
assert.equal(both[0].calls.filter((x) => x === "create").length, 1, "one session created");
assert.equal(table.filter((r) => r.status === "pending" && r.stripe_checkout_session_id).length, 1);

// The earlier request's row only shows up after ours was checked: ours is closed, never handed out.
table = [];
duringCreate = () => { table.push({ ...row("pending", "", 5_000), stripe_checkout_session_id: null }); };
const beatenLate = await checkout();
duringCreate = () => {};
assert.equal(beatenLate.response.status, 502);
assert.deepEqual(beatenLate.calls, ["create", `expire:cs_test_new${made}`]);
assert.equal(beatenLate.result.url, undefined);

// The payment screen while its form is not there: a way to the free pack.
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { EmbeddedPayment } = await import("../src/components/embedded-payment");
const screen = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(EmbeddedPayment, {
  payment: { mode: "embedded", sessionId: "cs_test_old", clientSecret: "cs_test_old_secret_x", publishableKey: "pk_test_x" }, onBack: () => {}, onRetry: () => {}
})));
assert.match(screen, /href="\/home#starter-pack"[^>]*>See my free starter pack</);

// Home for someone who hit the pause earlier today is first drawn on the server, where there is no document.
const { ResumeCard } = await import("../src/components/app/resume-card");
const home = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(ResumeCard, { data: {} as never, paymentsPaused: true })));
assert.match(home, /Payments are paused.*nothing was charged.*Check again/);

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
