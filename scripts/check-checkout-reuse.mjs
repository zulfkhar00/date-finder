import assert from "node:assert/strict";
import { reuseOpenCheckout, REUSE_WINDOW_MS } from "../src/lib/checkout-reuse.ts";
import { onboardingSchema, reservationSchema } from "../src/lib/reservation.ts";

// Retry safety: same open session is reused, expired ones are retired, paid ones are never re-sold.
function deps(rows, sessions, log = []) {
  return {
    findPending: async () => rows,
    retrieve: async (id) => { if (!sessions[id]) throw new Error("network"); return sessions[id]; },
    expire: async (id) => { if (sessions[id].expireFails) throw new Error("already complete"); log.push(`closed:${id}`); },
    markExpired: async (id) => { log.push(id); },
    respond: (s) => { if (!s.client_secret) throw new Error("no secret"); return { sessionId: s.id }; }
  };
}
const row = (id, session) => ({ id, stripe_checkout_session_id: session, created_at: new Date().toISOString() });

let log = [];
let r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: { id: "cs_test_a", status: "open", client_secret: "x" } }, log), "a@b.co");
assert.deepEqual(r, { kind: "reuse", reservationId: "r1", sessionId: "cs_test_a", response: { sessionId: "cs_test_a" } });

r = await reuseOpenCheckout(deps([row("r1", "cs_test_a"), row("r0", "cs_test_b")], { cs_test_a: { id: "cs_test_a", status: "expired" }, cs_test_b: { id: "cs_test_b", status: "open", client_secret: "y" } }, log), "a@b.co");
assert.equal(r.reservationId, "r0");
assert.deepEqual(log, ["r1"]); // expired one retired, older open one reused

log = [];
r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: { id: "cs_test_a", status: "expired" } }, log), "a@b.co");
assert.deepEqual(r, { kind: "new", replaced: false }); // expired session: caller creates a fresh one
assert.deepEqual(log, ["r1"]);

r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: { id: "cs_test_a", status: "complete", payment_status: "paid" } }), "a@b.co");
assert.equal(r.kind, "paid");

log = [];
r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], {}, log), "a@b.co"); // Stripe unreachable: no guess, no expiry, no second session
assert.equal(r.kind, "unknown");
assert.deepEqual(log, []);

r = await reuseOpenCheckout({ ...deps([], {}), findPending: async () => { throw new Error("db"); } }, "a@b.co");
assert.equal(r.kind, "unknown");
r = await reuseOpenCheckout(deps([row("r1", null)], {}), "a@b.co");
assert.equal(r.kind, "new");
assert.ok(REUSE_WINDOW_MS < 24 * 3600 * 1000);

// A session Stripe does not know on this account cannot be paid, so it does not block a new one.
r = await reuseOpenCheckout({ ...deps([row("r1", "cs_test_gone")], {}), retrieve: async () => { throw Object.assign(new Error("No such session"), { code: "resource_missing" }); } }, "a@b.co");
assert.equal(r.kind, "new");

// Its payment page did not load: close it first, then allow a new one.
const open = { id: "cs_test_a", status: "open", client_secret: "x" };
log = [];
r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: open }, log), "a@b.co", "cs_test_a");
assert.deepEqual(r, { kind: "new", replaced: true });
assert.deepEqual(log, ["closed:cs_test_a", "r1"]);
log = [];
r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: { ...open, expireFails: true } }, log), "a@b.co", "cs_test_a");
assert.equal(r.kind, "unknown", "could not close it: never a second payable session");
assert.deepEqual(log, []);
// Too old to reuse but still open at Stripe, or unable to serve this client: closed before anything new.
for (const old of [{ ...row("r1", "cs_test_a"), created_at: new Date(Date.now() - 23.5 * 3600 * 1000).toISOString() }]) {
  log = [];
  r = await reuseOpenCheckout(deps([old], { cs_test_a: open }, log), "a@b.co");
  assert.deepEqual(log, ["closed:cs_test_a", "r1"]);
}
log = [];
r = await reuseOpenCheckout(deps([row("r1", "cs_test_a")], { cs_test_a: { id: "cs_test_a", status: "open" } }, log), "a@b.co");
assert.deepEqual(log, ["closed:cs_test_a", "r1"]);

// Every earlier reservation is checked before one is handed back.
const two = [row("r1", "cs_test_new"), row("r0", "cs_test_old")];
const openNew = { id: "cs_test_new", status: "open", client_secret: "n" };
log = [];
r = await reuseOpenCheckout(deps(two, { cs_test_new: openNew, cs_test_old: { id: "cs_test_old", status: "complete", payment_status: "paid" } }, log), "a@b.co");
assert.equal(r.kind, "paid", "an older session paid, webhook not in yet");
assert.deepEqual(log, []);
r = await reuseOpenCheckout(deps(two, { cs_test_new: openNew }, log), "a@b.co");
assert.equal(r.kind, "unknown", "an older one cannot be looked up");
log = [];
r = await reuseOpenCheckout(deps(two, { cs_test_new: openNew, cs_test_old: { id: "cs_test_old", status: "open", client_secret: "o" } }, log), "a@b.co");
assert.equal(r.sessionId, "cs_test_new");
assert.deepEqual(log, ["closed:cs_test_old", "r0"], "only one stays payable");
r = await reuseOpenCheckout(deps([{ ...row("r9", "cs_test_paid"), status: "paid" }], {}), "a@b.co");
assert.equal(r.kind, "paid", "the webhook already marked it paid");

// The pay step must work when every optional onboarding question was skipped.
const base = { ageConfirmed: true, email: "A@B.co", datingPreference: "all_genders", relationshipGoal: "meaningful", dateFrequency: "twice_monthly", termsAccepted: true };
assert.equal(reservationSchema.parse({ ...base, city: "" }).city, "Not given");
assert.equal(reservationSchema.parse({ ...base, city: " Leeds " }).city, "Leeds");
assert.equal(onboardingSchema.safeParse({ name: "", apps: [], ageMin: 18, ageMax: 99, interests: "" }).success, true);
assert.equal(onboardingSchema.safeParse({ name: "Al", age: 17, apps: [], ageMin: 18, ageMax: 99, interests: "" }).success, false);
console.log("checkout reuse: same session, expired retry, paid guard and skipped answers passed");
