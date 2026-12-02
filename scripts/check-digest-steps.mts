import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLIENT_EVENTS, ONBOARDING_STEP_EVENTS } from "../src/lib/attribution.ts";
import { buildDigestText } from "../src/lib/digest.ts";
import { ANSWER_STEPS, PAY_SCREEN_STEP, STEP_KEYS } from "../src/lib/onboarding-funnel.ts";
import { computeRealFunnel, type EventRow, type ReservationRow } from "../src/lib/real-funnel.ts";
import { buildTrafficModel, periodStats } from "../src/lib/traffic-report.ts";

// The digest's onboarding step lines, on synthetic rows only: no network, no database, no Telegram.

const NOW = Date.UTC(2026, 11, 1, 17, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

// ---- the shared list covers today's flow ----
const steps = [...ANSWER_STEPS, PAY_SCREEN_STEP];
const listed = new Set<string>(steps.map((s) => s.event));
for (const event of ONBOARDING_STEP_EVENTS) assert.ok(listed.has(event), `onboarding screen event ${event} is missing from the digest steps`);
for (const event of listed) assert.ok((CLIENT_EVENTS as readonly string[]).includes(event), `${event} is not accepted by /api/event`);
const onboardingSource = ["flow.tsx", "account-step.tsx"].map((f) => readFileSync(new URL(`../src/app/onboarding/${f}`, import.meta.url), "utf8")).join("\n");
for (const event of listed) assert.ok(onboardingSource.includes(`"${event}"`), `nothing in onboarding sends ${event}`);

// ---- synthetic visits ----
const NEW_GUEST = ["page_view", "get_started", "reserve_start", "ob_basics_done", "reserve_step_2", "ob_code_sent", "ob_code_verified", "reserve_step_3", "ob_apps", "ob_about", "ob_type", "ob_photos", "ob_consent", "ob_consent_ok", "onboarding_complete", "ob_pay"];
const events: EventRow[] = [];
let n = 0;
function visit(names: string[], at: number, extra: Partial<EventRow> = {}, id = `visit-${++n}`) {
  names.forEach((event, i) => events.push({ created_at: iso(at + i * 20_000), event, session_id: id, variant: "noswipe", utm_campaign: null, dedupe_key: null, ...extra }));
}
/** `last` = the furthest event a group of new guests reached; counts are [last 24h, 2 to 29 days ago]. */
const GROUPS: { last: string; day: number; older: number }[] = [
  { last: "get_started", day: 3, older: 6 },
  { last: "reserve_start", day: 4, older: 22 },
  { last: "reserve_step_2", day: 3, older: 17 },
  { last: "ob_code_sent", day: 2, older: 9 },
  { last: "reserve_step_3", day: 0, older: 1 },
  { last: "ob_apps", day: 1, older: 4 },
  { last: "ob_about", day: 0, older: 2 },
  { last: "ob_type", day: 0, older: 2 },
  { last: "ob_photos", day: 1, older: 3 },
  { last: "ob_consent", day: 0, older: 2 },
  { last: "ob_pay", day: 2, older: 12 }
];
for (const group of GROUPS) {
  const names = NEW_GUEST.slice(0, NEW_GUEST.indexOf(group.last) + 1);
  for (let i = 0; i < group.day; i += 1) visit(names, NOW - 3 * HOUR);
  for (let i = 0; i < group.older; i += 1) visit(names, NOW - (2 + (i % 27)) * DAY);
}
// A member coming back to the pay screen: counts as opened and pay screen, never as the guest-only steps.
visit(["reserve_start", "ob_pay"], NOW - 2 * HOUR);
// None of these may count: a founder signed in, an account flagged internal, our probe browser, a bot, a Stripe test checkout.
const FLAGGED = "44444444-4444-4444-8444-444444444444";
visit(NEW_GUEST, NOW - HOUR, { account_internal: true });
visit(NEW_GUEST, NOW - HOUR, { user_id: FLAGGED });
visit(NEW_GUEST, NOW - HOUR, {}, "00000000-aaaa-4aaa-8aaa-000000000001");
visit(NEW_GUEST, NOW - HOUR, { device: "bot" });
visit(NEW_GUEST, NOW - HOUR, {}, "stripe-test-visit");
visit(["checkout_created"], NOW - HOUR, { dedupe_key: "checkout_created:cs_test_synthetic" }, "stripe-test-visit");
// A repeated event in one visit counts once.
visit(["page_view", "reserve_start", "ob_apps", "ob_apps"], NOW - 5 * DAY);

const reservation = (i: number, at: number, status: string): ReservationRow =>
  ({ created_at: iso(at), email: `synthetic.person${i}@mailbox.dev`, status, paid_at: status === "paid" ? iso(at + 60_000) : null, stripe_checkout_session_id: `cs_live_synthetic${i}`, variant: "noswipe", utm_campaign: null });
const reservations = [reservation(1, NOW - HOUR, "pending"), ...Array.from({ length: 5 }, (_, i) => reservation(i + 2, NOW - (3 + i) * DAY, i === 0 ? "paid" : "pending"))];

const internalUserIds = new Set([FLAGGED]);
const day = computeRealFunnel(events, reservations, 1, new Date(NOW), undefined, { internalUserIds });
const month = computeRealFunnel(events, reservations, 30, new Date(NOW), undefined, { internalUserIds });

// ---- the digest text ----
const signups = { day: 3, month: 31, captureSince: iso(NOW - 40 * DAY), excludedInternal30d: 0 };
const text = buildDigestText({ now: new Date(NOW), day, month, signups, refs: "none" });
if (process.argv.includes("--print")) console.log(text);
assert.equal(text, [
  "📊 Daily digest, Tue, Dec 1 (last 24h, real traffic only)",
  "Page views (visitors): 16 (30d 97)",
  "Get started clicks: 16 (30d 96)",
  "Confirmed signups (first email confirmation): 3 (30d 31)",
  "Onboarding opened: 14 (30d 89)",
  "· Basics accepted: 9 (30d 61)",
  "· Email screen (guests): 9 (30d 61)",
  "· Code sent (guests): 6 (30d 41)",
  "· Code accepted (guests): 4 (30d 30)",
  "· Signed in with code: 4 (30d 30)",
  "· Apps screen: 4 (30d 30)",
  "· About screen: 3 (30d 24)",
  "· Type screen: 3 (30d 22)",
  "· Photos screen: 3 (30d 20)",
  "· Consent screen: 2 (30d 16)",
  "· Consent accepted: 2 (30d 14)",
  "Onboarding done: 2 (30d 14)",
  "· Pay screen: 3 (30d 15)",
  "Checkout opened: 1 (30d 6)",
  "Paid $1: 0 (30d 1)",
  "Paid by ref: none",
  "Excluded (30d): 0 founder, 0 test email, 0 Stripe test checkouts, 4 internal sessions"
].join("\n"));

// ---- a failed query shows n/a on every step line, never zero ----
for (const [d, m] of [[null, month], [day, null], [null, null]] as const) {
  const partial = buildDigestText({ now: new Date(NOW), day: d, month: m, signups, refs: null });
  for (const step of steps) {
    const value = (f: typeof day | null) => (f ? String(f.steps[step.key]) : "n/a");
    assert.ok(partial.split("\n").includes(`· ${step.label}: ${value(d)} (30d ${value(m)})`), `${step.label} with ${d ? "30d" : "24h"} failed`);
  }
}

// ---- the digest and /admin/traffic agree on the same rows ----
for (const [funnel, days] of [[day, 1], [month, 30]] as const) {
  const model = buildTrafficModel(events, reservations, undefined, { internalUserIds, nowMs: NOW });
  const { totals, screens } = periodStats(model, NOW - days * DAY, NOW + 1);
  assert.equal(totals.opened, funnel.reserveStarts, `opened, ${days}d`);
  assert.equal(totals.done, funnel.onboardingComplete, `done, ${days}d`);
  assert.equal(totals.checkouts, funnel.checkouts, `checkouts, ${days}d`);
  assert.equal(totals.paid, funnel.paid, `paid, ${days}d`);
  for (const key of STEP_KEYS) assert.equal(screens[key], funnel.steps[key], `${key}, ${days}d`);
  assert.equal(totals.step2, funnel.steps.step2, `channel table email screen, ${days}d`);
  assert.equal(totals.step3, funnel.steps.step3, `channel table signed in, ${days}d`);
}

console.log("check-digest-steps: ok");
