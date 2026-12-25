import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLIENT_EVENTS, ONBOARDING_STEP_EVENTS } from "../src/lib/attribution.ts";
import { computeCheckoutReport, type CheckoutEventRow } from "../src/lib/checkout-report.ts";
import { loadDigestCheckouts } from "../src/app/admin/_lib/checkout-data.ts";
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
  for (let i = 0; i < group.day; i += 1) {
    const id = `visit-${n + 1}`;
    visit(names, NOW - 3 * HOUR);
    // "One field first": the name + who screen after the code is the same event with detail.fields = name_who (only the last 24 h here, so the 30-day column shows it too).
    if (names.includes("ob_apps")) events.push({ created_at: iso(NOW - 3 * HOUR + 150_000), event: "ob_basics_done", session_id: id, variant: "noswipe", utm_campaign: null, dedupe_key: null, detail: { flow: "age_first", fields: "name_who" } });
  }
  for (let i = 0; i < group.older; i += 1) visit(names, NOW - (2 + (i % 27)) * DAY);
}
// A member coming back to the pay screen: counts as opened and pay screen, never as the guest-only steps.
// Their country is outside PAID_COUNTRIES, so the pay screen showed the country notice instead of a checkout button.
visit(["reserve_start", "ob_pay", "checkout_blocked_country"], NOW - 2 * HOUR, { country: "BR" });
// The notice on the first screen, in a visit that never reached the pay screen: not a pay screen that could not pay.
visit(["checkout_blocked_country"], NOW - 3 * HOUR, {}, "visit-1");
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
// A country notice can precede a later successful checkout in the same browser session.
const returningVisit: EventRow[] = [
  { ...events[0], session_id: "returning-visit", event: "checkout_blocked_country", created_at: iso(NOW - 4 * HOUR) },
  { ...events[0], session_id: "returning-visit", event: "ob_pay", created_at: iso(NOW - 3 * HOUR) },
  { ...events[0], session_id: "returning-visit", event: "checkout_created", created_at: iso(NOW - 2 * HOUR) },
];
const returningFunnel = computeRealFunnel(returningVisit, [], 1, new Date(NOW));
assert.equal(returningFunnel.steps.payScreen, 1);
assert.equal(returningFunnel.payScreenBlocked, 0);
assert.deepEqual(returningFunnel.payScreenBlockedCountries, {});

// ---- which countries the blocked pay screens are in ----
{
  const rows: EventRow[] = [];
  let k = 0;
  const blocked = (country: string | null, at: number, times: number) => {
    for (let i = 0; i < times; i += 1) {
      for (const event of ["reserve_start", "ob_pay", "checkout_blocked_country"]) rows.push({ ...events[0], session_id: `blocked-${k}`, event, country, created_at: iso(at) });
      k += 1;
    }
  };
  const recent = NOW - 2 * HOUR, older = NOW - 5 * DAY;
  blocked("BR", recent, 2); blocked("BR", older, 7);
  blocked("IN", older, 5);
  blocked("NG", older, 3);
  blocked(null, recent, 1); blocked("XX", older, 1); // both unknown
  blocked("de", older, 2);
  blocked("FR", older, 1); blocked("PL", older, 1); blocked("ZA", older, 1);
  // The notice row has no country but another event of the visit does.
  for (const [event, country] of [["reserve_start", "KE"], ["ob_pay", "KE"], ["checkout_blocked_country", null]] as const) rows.push({ ...events[0], session_id: "country-from-visit", event, country, created_at: iso(recent) });
  // Not blocked, so no country is listed: never reached the pay screen, or a checkout was created.
  rows.push({ ...events[0], session_id: "no-pay-screen", event: "checkout_blocked_country", country: "JP", created_at: iso(recent) });
  for (const event of ["ob_pay", "checkout_blocked_country", "checkout_created"]) rows.push({ ...events[0], session_id: "got-checkout", event, country: "JP", created_at: iso(recent) });
  const d = computeRealFunnel(rows, [], 1, new Date(NOW));
  const m = computeRealFunnel(rows, [], 30, new Date(NOW));
  assert.deepEqual(d.payScreenBlockedCountries, { BR: 2, KE: 1, "??": 1 });
  assert.deepEqual(m.payScreenBlockedCountries, { BR: 9, IN: 5, NG: 3, "??": 2, DE: 2, FR: 1, KE: 1, PL: 1, ZA: 1 });
  for (const f of [d, m]) assert.equal(Object.values(f.payScreenBlockedCountries).reduce((a, b) => a + b, 0), f.payScreenBlocked);
  const lines = buildDigestText({ now: new Date(NOW), day: d, month: m, signups: null, refs: null }).split("\n");
  const at = lines.indexOf("· Pay screen, country notice and no recorded checkout: 4 (30d 25)");
  assert.ok(at >= 0);
  assert.equal(lines[at + 1], "· Blocked countries (30d): BR 9, IN 5, NG 3, ?? 2, DE 2, other 4");
  // Nothing blocked, or the 30d query failed: no line at all.
  for (const month of [returningFunnel, null]) assert.ok(!buildDigestText({ now: new Date(NOW), day: d, month, signups: null, refs: null }).includes("Blocked countries"));
}


// ---- the digest text ----
const signups = { day: 3, month: 31, captureSince: iso(NOW - 40 * DAY), excludedInternal30d: 0 };
// What happened after "Checkout opened": the six synthetic reservations above are the opened checkouts.
const checkoutEvents: CheckoutEventRow[] = [];
const sessionOf = (i: number) => `${String(i).padStart(8, "0")}-2222-4222-8222-222222222222`;
function diag(i: number, event: string, at: number, extra: Partial<CheckoutEventRow> = {}, cs = `cs_live_synthetic${i}`) {
  checkoutEvents.push({ created_at: iso(at), event, session_id: sessionOf(i), dedupe_key: `${event}:${cs}`, device: "mobile", country: "US", detail: { checkout_id: cs }, ...extra });
}
const created = (i: number, at: number) => diag(i, "checkout_created", at);
// 1 (today): form loaded, pay pressed, card declined (Stripe and the browser both say so), then closed.
created(1, NOW - HOUR); diag(1, "checkout_form_ready", NOW - HOUR + 1_000); diag(1, "payment_submit", NOW - HOUR + 2_000);
diag(1, "stripe_payment_failed", NOW - HOUR + 3_000, { dedupe_key: "evt_synthetic1" });
diag(1, "payment_error", NOW - HOUR + 4_000); diag(1, "checkout_closed", NOW - HOUR + 5_000);
// 2: paid; the browser also reported a close (the tab was hidden for the bank's page), which is not leaving.
created(2, NOW - 3 * DAY); diag(2, "checkout_form_ready", NOW - 3 * DAY + 1_000); diag(2, "checkout_closed", NOW - 3 * DAY + 2_000);
// 3: the form failed to load, then the visitor left.
created(3, NOW - 4 * DAY); diag(3, "checkout_form_error", NOW - 4 * DAY + 1_000); diag(3, "checkout_closed", NOW - 4 * DAY + 2_000);
// 4: form loaded, left without pressing pay. 5: only a browser-side payment error. 6: nothing reported.
created(4, NOW - 5 * DAY); diag(4, "checkout_form_ready", NOW - 5 * DAY + 1_000); diag(4, "checkout_closed", NOW - 5 * DAY + 2_000);
created(5, NOW - 6 * DAY); diag(5, "checkout_form_ready", NOW - 6 * DAY + 1_000); diag(5, "payment_error", NOW - 6 * DAY + 2_000);
created(6, NOW - 7 * DAY);
// Never counted: a bot, our probe browser, a Stripe test checkout, and Stripe test-mode webhook rows.
diag(7, "checkout_form_error", NOW - HOUR, { device: "bot" }, "cs_live_botbotbot01");
diag(8, "checkout_form_error", NOW - HOUR, { session_id: "00000000-bbbb-4bbb-8bbb-000000000008" }, "cs_live_probeprobe1");
diag(9, "checkout_form_error", NOW - HOUR, {}, "cs_test_synthetic999");
diag(10, "stripe_payment_failed", NOW - HOUR, { session_id: null, dedupe_key: "evt_test", detail: { code: "card_declined", test: true } });
for (const id of ["cs_live_botbotbot01", "cs_live_probeprobe1", "cs_test_synthetic999"]) {
  const row = checkoutEvents.find((e) => e.detail?.checkout_id === id)!;
  checkoutEvents.push({ ...row, event: "checkout_created", dedupe_key: `checkout_created:${id}` });
}
const signalsFor = (days: number) => computeCheckoutReport(checkoutEvents, reservations, new Date(NOW), days).signals;
const checkouts = { day: signalsFor(1), month: signalsFor(30) };
assert.deepEqual(checkouts.day, { opened: 1, formLoaded: 1, formError: 0, payPressed: 1, paymentFailed: 1, closedUnpaid: 1, beforeTracking: 0 });
assert.deepEqual(checkouts.month, { opened: 6, formLoaded: 4, formError: 1, payPressed: 3, paymentFailed: 2, closedUnpaid: 3, beforeTracking: 0 });

const text = buildDigestText({ now: new Date(NOW), day, month, checkouts, signups, refs: "none" });
if (process.argv.includes("--print")) console.log(text);
assert.equal(text, [
  "📊 Daily digest, Tue, Dec 1 (last 24h, real traffic only)",
  "Page views (visitors): 16 (30d 97)",
  "Get started clicks: 16 (30d 96)",
  "Confirmed signups (first email confirmation): 3 (30d 31)",
  "Onboarding opened: 14 (30d 89)",
  "· First screen accepted (birthday): 9 (30d 61)",
  "· Email screen (guests): 9 (30d 61)",
  "· Code sent (guests): 6 (30d 41)",
  "· Code accepted (guests): 4 (30d 30)",
  "· Signed in with code: 4 (30d 30)",
  "· Name + who accepted (after the code): 4 (30d 4)",
  "· Apps screen: 4 (30d 30)",
  "· About screen: 3 (30d 24)",
  "· Type screen: 3 (30d 22)",
  "· Photos screen: 3 (30d 20)",
  "· Consent screen: 2 (30d 16)",
  "· Consent accepted: 2 (30d 14)",
  "Onboarding done: 2 (30d 14)",
  "· Pay screen: 3 (30d 15)",
  "· Pay screen, country notice and no recorded checkout: 1 (30d 1)",
  "· Blocked countries (30d): BR 1",
  "Checkout opened: 1 (30d 6)",
  "· Payment form loaded: 1 (30d 4)",
  "· Payment form error: 0 (30d 1)",
  "· Pay pressed: 1 (30d 3)",
  "· Payment error or failed: 1 (30d 2)",
  "· Closed without paying: 1 (30d 3)",
  "Paid $1: 0 (30d 1)",
  "Paid by ref: none",
  "Left out as automated or unclear: 1 bot, 0 suspect (30d 1 bot, 0 suspect)",
  "Excluded (30d): 0 founder, 0 test email, 0 Stripe test checkouts, 4 internal sessions"
].join("\n"));

// ---- checkouts opened before the browser reported anything: said, not counted as "form never loaded" ----
{
  const early = { ...reservation(7, Date.parse("2026-11-19T12:00:00Z"), "expired") };
  const signals = (days: number) => computeCheckoutReport(checkoutEvents, [...reservations, early], new Date(NOW), days).signals;
  const withEarly = { day: signals(1), month: signals(30) };
  assert.equal(withEarly.month.opened, 7);
  assert.equal(withEarly.month.formLoaded, 4, "an untracked checkout is not a loaded form");
  assert.equal(withEarly.month.beforeTracking, 1);
  const lines = buildDigestText({ now: new Date(NOW), day, month, checkouts: withEarly, signups, refs: "none" }).split("\n");
  const at = lines.indexOf("· Opened before browser tracking (Nov 20): 0 (30d 1)");
  assert.ok(at > lines.indexOf("· Closed without paying: 1 (30d 3)") && at < lines.indexOf("Paid $1: 0 (30d 1)"), "untracked line sits under the checkout lines");
}

// ---- a failed query shows n/a on every step line, never zero ----
for (const [d, m] of [[null, month], [day, null], [null, null]] as const) {
  const partial = buildDigestText({ now: new Date(NOW), day: d, month: m, checkouts, signups, refs: null });
  for (const step of steps) {
    const value = (f: typeof day | null) => (f ? String(f.steps[step.key]) : "n/a");
    assert.ok(partial.split("\n").includes(`· ${step.label}: ${value(d)} (30d ${value(m)})`), `${step.label} with ${d ? "30d" : "24h"} failed`);
  }
}

// ---- the checkout lines: n/a when their query fails, and nothing else changes ----
const LABELS = ["Payment form loaded", "Payment form error", "Pay pressed", "Payment error or failed", "Closed without paying"];
const withoutCheckouts = buildDigestText({ now: new Date(NOW), day, month, checkouts: null, signups, refs: "none" }).split("\n");
for (const label of LABELS) assert.ok(withoutCheckouts.includes(`· ${label}: n/a (30d n/a)`), `${label} when the query failed`);
assert.deepEqual(withoutCheckouts.filter((l) => !l.includes("n/a")), text.split("\n").filter((l) => !LABELS.some((label) => l.startsWith(`· ${label}:`))));

// The loader: reads only, answers null on a failed read, and null (never zeros) before the detail column exists.
function fakeSupabase(fail: (table: string, columns: string) => string | null, rows: Record<string, unknown[]>) {
  return { from(table: string) {
    let columns = "";
    const query: Record<string, unknown> = {
      select(c: string) { columns = c; return query; },
      order: () => query, gte: () => query, eq: () => query,
      range: async () => { const code = fail(table, columns); return code ? { data: null, error: { code } } : { data: rows[table] ?? [], error: null }; }
    };
    return query; // no insert / update / delete / rpc: a write would throw
  } } as never;
}
const tables = { funnel_events: checkoutEvents, reservations, profiles: [] };
const quiet = console.error;
async function checkLoader() {
  console.error = () => undefined;
  try {
    assert.deepEqual(await loadDigestCheckouts(fakeSupabase(() => null, tables), new Date(NOW)), checkouts);
    for (const broken of ["funnel_events", "reservations", "profiles"]) {
      assert.equal(await loadDigestCheckouts(fakeSupabase((t) => (t === broken ? "57014" : null), tables), new Date(NOW)), null, `${broken} unreadable`);
    }
    assert.equal(await loadDigestCheckouts(fakeSupabase((t, c) => (t === "funnel_events" && c.includes("detail") ? "42703" : null), tables), new Date(NOW)), null, "no detail column: Stripe test rows could not be told apart");
  } finally {
    console.error = quiet;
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

void checkLoader().then(() => console.log("check-digest-steps: ok"));
