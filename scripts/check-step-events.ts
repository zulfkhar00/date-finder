// Per-step onboarding events and the admin step funnel: once-per-session guard (back, double submit, refresh,
// blocked storage), payloads without personal data, the code-error reason, the zero-count funnel and UTC windows.
// Synthetic data, no browser, no network, no database.
// Run with: node --conditions=react-server --import tsx scripts/check-step-events.ts
process.env.TZ = "America/Los_Angeles"; // the windows below must not move with the machine zone
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientEventSchema, CLIENT_EVENTS, SERVER_EVENTS } from "../src/lib/attribution";
import { trackEvent, getFunnelSessionId } from "../src/lib/attribution-client";
import { resetPresenceForTests } from "../src/lib/client-signals";
import type { LoginState } from "../src/lib/app/sign-in-code";
import { ANSWER_STEPS } from "../src/lib/onboarding-funnel";
import { CODE_ERROR_REASONS, ONBOARDING_ONCE_EVENTS, cleanBasicsDetail, cleanCodeErrorDetail, codeErrorReason, onVerifiedCode, onboardingDedupeKey, refineCodeError } from "../src/lib/onboarding-events";
import { formatRatio, stepFunnel, stepFunnelRows, stepFunnelWindow, STEP_NOTES } from "../src/lib/step-funnel";
import { buildTrafficModel, emptyCodeSide, periodStats, type TrafficEvent } from "../src/lib/traffic-report";
import { utcWindowStart } from "../src/lib/bot-quality";

// ---------- A fake browser ----------
type Sent = { url: string; body: string };
class Mem {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}
class BlockedStorage {
  getItem(): string | null { throw new Error("SecurityError"); }
  setItem(): void { throw new Error("SecurityError"); }
  removeItem(): void { throw new Error("SecurityError"); }
}
const sent: Sent[] = [];
type Browser = { session: unknown; local: unknown; fetchThrows?: boolean; beacon?: "throws" | "false" | "absent" };
function install(b: Browser) {
  sent.length = 0;
  resetPresenceForTests();
  const g = globalThis as Record<string, unknown>;
  const nav: Record<string, unknown> = { webdriver: false, languages: ["en-US"], userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" };
  if (b.beacon === "throws") nav.sendBeacon = () => { throw new Error("blocked"); };
  else if (b.beacon === "false") nav.sendBeacon = () => false;
  g.window = { sessionStorage: b.session, localStorage: b.local, location: { protocol: "https:", origin: "https://www.noswipe.app", pathname: "/onboarding", search: "" }, addEventListener() {}, history: { state: null } };
  g.document = { cookie: "", referrer: "", visibilityState: "visible", addEventListener() {} };
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
  g.fetch = (url: string, init: { body: string }) => {
    if (b.fetchThrows) throw new Error("blocked by an extension");
    sent.push({ url, body: init.body });
    return Promise.resolve(new Response(null, { status: 204 }));
  };
}
const bodies = () => sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
const count = (event: string) => bodies().filter((x) => x.event === event).length;

// ---------- Once per session: back button, double submit, refresh ----------
{
  const session = new Mem();
  install({ session, local: new Mem() });
  for (const event of ONBOARDING_ONCE_EVENTS) {
    trackEvent(event, { oncePerSession: true, ...(event === "ob_code_error" ? { onceKey: "wrong", detail: { reason: "wrong" } } : {}) });
    trackEvent(event, { oncePerSession: true, ...(event === "ob_code_error" ? { onceKey: "wrong", detail: { reason: "wrong" } } : {}) }); // double submit
    trackEvent(event, { oncePerSession: true, ...(event === "ob_code_error" ? { onceKey: "wrong", detail: { reason: "wrong" } } : {}) }); // back, then forward again
  }
  for (const event of ONBOARDING_ONCE_EVENTS) assert.equal(count(event), 1, `${event} fires once`);
  // A refresh mid-step: the module state is gone, the tab's storage is not.
  const sid = getFunnelSessionId();
  install({ session, local: new Mem() });
  assert.equal(getFunnelSessionId(), sid, "same funnel session after a refresh");
  for (const event of ONBOARDING_ONCE_EVENTS) trackEvent(event, { oncePerSession: true, ...(event === "ob_code_error" ? { onceKey: "wrong", detail: { reason: "wrong" } } : {}) });
  assert.equal(sent.length, 0, "a refresh does not send any step again");
  // Each reason of a refused code records once; a second wrong code does not.
  trackEvent("ob_code_error", { oncePerSession: true, onceKey: "expired", detail: { reason: "expired" } });
  trackEvent("ob_code_error", { oncePerSession: true, onceKey: "expired", detail: { reason: "expired" } });
  trackEvent("ob_code_error", { oncePerSession: true, onceKey: "wrong", detail: { reason: "wrong" } });
  assert.deepEqual(bodies().map((x) => (x.detail as { reason: string }).reason), ["expired"]);
  // A new tab session (new storage) is a new session: it may send again.
  install({ session: new Mem(), local: new Mem() });
  trackEvent("ob_basics_done", { oncePerSession: true });
  assert.equal(count("ob_basics_done"), 1);
}

// ---------- Storage or analytics blocked: no crash, nothing sent ----------
{
  install({ session: new BlockedStorage(), local: new BlockedStorage() });
  for (const event of ONBOARDING_ONCE_EVENTS) assert.doesNotThrow(() => trackEvent(event, { oncePerSession: true }), `${event} with blocked storage`);
  assert.equal(sent.length, 0, "no stable session without storage: the once-per-session event is simply not sent");
  assert.doesNotThrow(() => trackEvent("page_view"), "page_view with blocked storage");

  install({ session: new Mem(), local: new Mem(), fetchThrows: true, beacon: "throws" });
  for (const event of ONBOARDING_ONCE_EVENTS) assert.doesNotThrow(() => trackEvent(event, { oncePerSession: true, beacon: true }), `${event} with the network blocked`);
  assert.equal(sent.length, 0);
  install({ session: new Mem(), local: new Mem(), beacon: "false" });
  assert.doesNotThrow(() => trackEvent("ob_basics_done", { oncePerSession: true, beacon: true }));
  assert.equal(count("ob_basics_done"), 1, "a refusing sendBeacon falls back to fetch");

  // No window at all (server render, a worker): nothing to do.
  const g = globalThis as Record<string, unknown>;
  const keepWindow = g.window;
  delete g.window;
  assert.doesNotThrow(() => trackEvent("ob_basics_done", { oncePerSession: true }));
  g.window = keepWindow;
}

// ---------- No email, code or name in any payload ----------
{
  install({ session: new Mem(), local: new Mem() });
  // Even if a caller hands over personal data, nothing of it reaches the body.
  const dirty = { reason: "wrong", code: "482913", email: "sam@example.test", name: "Sam Example", paymentMethod: "sam@example.test" } as unknown as { reason?: string };
  trackEvent("ob_code_error", { oncePerSession: true, onceKey: "wrong", detail: dirty });
  for (const event of ONBOARDING_ONCE_EVENTS.filter((e) => e !== "ob_code_error")) trackEvent(event, { oncePerSession: true });
  trackEvent("reserve_start", { oncePerSession: true });
  for (const s of sent) {
    const { sessionId, ...rest } = JSON.parse(s.body) as { sessionId: string };
    assert.match(sessionId, /^[0-9a-f-]{36}$/);
    const text = JSON.stringify(rest); // the random session id may contain any digits
    assert.doesNotMatch(text, /@/, "no email in a payload");
    assert.doesNotMatch(text, /\d{6}/, "no code in a payload");
    assert.doesNotMatch(text, /Sam|Example|482913/, "no name or code");
  }
  const err = bodies().find((x) => x.event === "ob_code_error")!;
  assert.deepEqual(err.detail, { reason: "wrong" }, "only the reason");
  const allowed = new Set(["sessionId", "event", "variant", "utmCampaign", "ref", "utmSource", "utmMedium", "utmContent", "detail", "signals", "referrer", "landingPath", "checkoutId"]);
  for (const b of bodies()) for (const key of Object.keys(b)) assert.ok(allowed.has(key), `unexpected payload key ${key}`);

  // The server schema drops it again, whatever a forged client sends.
  const parsed = clientEventSchema.parse({ sessionId: "11111111-1111-4111-8111-111111111111", event: "ob_code_error", detail: { reason: "wrong", code: "123456", email: "a@b.co", name: "Ann" }, signals: ["webdriver", "passive_onboarding"] });
  assert.deepEqual(parsed.detail, { reason: "wrong" });
  assert.deepEqual(parsed.signals, ["webdriver"]);
  assert.deepEqual(clientEventSchema.parse({ sessionId: "11111111-1111-4111-8111-111111111111", event: "ob_code_error", detail: { reason: "123456" } }).detail, {}, "a reason outside the enum is dropped");
  assert.deepEqual(clientEventSchema.parse({ sessionId: "11111111-1111-4111-8111-111111111111", event: "ob_code_error", detail: "482913" }).detail, {});
  for (const event of ONBOARDING_ONCE_EVENTS.filter((e) => e !== "ob_code_error" && e !== "ob_basics_done")) {
    const p = clientEventSchema.parse({ sessionId: "11111111-1111-4111-8111-111111111111", event, detail: { reason: "wrong", code: "123456", email: "a@b.co" } });
    assert.deepEqual(p.detail, {}, `${event} keeps no detail`);
  }
  // ob_basics_done keeps only the two flow tokens ("one field first"); a row without them is the old one-screen basics.
  const basicsOf = (detail: unknown) => clientEventSchema.parse({ sessionId: "11111111-1111-4111-8111-111111111111", event: "ob_basics_done", detail }).detail;
  assert.deepEqual(basicsOf({ flow: "age_first", fields: "birthday" }), { flow: "age_first", fields: "birthday" });
  assert.deepEqual(basicsOf({ flow: "age_first", fields: "name_who", email: "a@b.co", name: "Sam", birthday: "1990-01-01" }), { flow: "age_first", fields: "name_who" }, "nothing else is stored");
  assert.deepEqual(basicsOf({ flow: "age_first", fields: "everything" }), {}, "an unknown screen is dropped");
  assert.deepEqual(basicsOf({ flow: "other", fields: "birthday" }), {}, "an unknown flow is dropped");
  assert.deepEqual(basicsOf(undefined), {}, "no detail = the old flow");
  assert.deepEqual(basicsOf("name_who"), {});
  assert.deepEqual(cleanBasicsDetail([{ flow: "age_first", fields: "birthday" }]), {});
  assert.equal(clientEventSchema.safeParse({ sessionId: "11111111-1111-4111-8111-111111111111", event: "ob_code_entered" }).success, false, "unknown events are refused");
}

// ---------- Event list, dedupe keys, reasons ----------
for (const event of ONBOARDING_ONCE_EVENTS) assert.ok((CLIENT_EVENTS as readonly string[]).includes(event), `${event} is accepted by /api/event`);
const SID = "11111111-1111-4111-8111-111111111111";
assert.equal(onboardingDedupeKey("ob_basics_done", SID), `ob_basics_done:${SID}`);
assert.equal(onboardingDedupeKey("ob_basics_done", SID, "birthday"), `ob_basics_done:${SID}`, "the first screen keeps the key it always had");
assert.equal(onboardingDedupeKey("ob_basics_done", SID, "name_who"), `ob_basics_done:name_who:${SID}`, "the name + who screen records once more, under its own key");
assert.notEqual(onboardingDedupeKey("ob_basics_done", SID, "name_who"), onboardingDedupeKey("ob_basics_done", SID, "birthday"));
assert.equal(onboardingDedupeKey("ob_code_error", SID, "expired"), `ob_code_error:${SID}:expired`);
assert.equal(onboardingDedupeKey("ob_code_error", SID), `ob_code_error:${SID}:unknown`);
assert.notEqual(onboardingDedupeKey("ob_code_error", SID, "wrong"), onboardingDedupeKey("ob_code_error", SID, "expired"));
assert.ok(onboardingDedupeKey("ob_code_error", SID, "too_many").length < 300);
assert.deepEqual([...CODE_ERROR_REASONS], ["wrong", "expired", "too_many"]);
assert.deepEqual(cleanCodeErrorDetail({ reason: "too_many" }), { reason: "too_many" });
assert.deepEqual(cleanCodeErrorDetail(null), {});
assert.deepEqual(cleanCodeErrorDetail([{ reason: "wrong" }]), {});
assert.equal(codeErrorReason({ code: "otp_expired", status: 403 }), "wrong", "the provider answers wrong and expired alike");
assert.equal(codeErrorReason({ code: "over_request_rate_limit", status: 429 }), "too_many");
assert.equal(codeErrorReason({ status: 429 }), "too_many");
assert.equal(codeErrorReason(null), "wrong");
const HOUR = 3_600_000;
assert.equal(refineCodeError("wrong", 1_000, 1_000 + HOUR - 1, HOUR), "wrong");
assert.equal(refineCodeError("wrong", 1_000, 1_000 + HOUR, HOUR), "expired", "older than its lifetime");
assert.equal(refineCodeError("too_many", 1_000, 1_000 + 2 * HOUR, HOUR), "too_many");
assert.equal(refineCodeError("wrong", null, 5 * HOUR, HOUR), "wrong", "send time unknown");

// ---------- Route + SQL wiring ----------
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const route = read("../src/app/api/event/route.ts");
assert.match(route, /onboardingDedupeKey\(onceEvent, parsed\.data\.sessionId, reason \?\? basicsFields\)/);
assert.match(route, /detail: basics/, "the flow tokens are stored with ob_basics_done");
const sql = read("../supabase/2026-12-02-onboarding-step-events.sql");
const listed = new Set([...sql.slice(sql.indexOf("check (event in")).matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]));
for (const event of [...CLIENT_EVENTS, ...SERVER_EVENTS]) assert.ok(listed.has(event), `${event} is allowed by the event check`);
for (const event of ["try_cta_click", "try_result", "try_start"]) assert.ok(listed.has(event), `${event} (written by the try tool) is kept`);
assert.match(sql, /drop constraint if exists funnel_events_event_check/);
assert.match(sql, /enable row level security/);
assert.match(sql, /revoke all on public\.funnel_events from public, anon, authenticated/);
assert.doesNotMatch(sql, /drop table|delete from|truncate|update public/i, "additive only");
const flow = read("../src/app/onboarding/flow.tsx");
const account = read("../src/app/onboarding/account-step.tsx");
for (const [event, source] of [["ob_basics_done", flow], ["ob_consent_ok", flow], ["ob_code_verified", account], ["ob_code_resend", account], ["ob_code_error", account], ["ob_pay", flow]] as const) {
  assert.ok(source.includes(`"${event}"`), `onboarding sends ${event}`);
}
assert.match(flow, /def\.key === "basics"\) trackEvent\("ob_basics_done", \{ oncePerSession: true, detail: BIRTHDAY_DETAIL \}\)/);
assert.match(flow, /def\.key === "you" && !isBlank\) trackEvent\("ob_basics_done", \{ oncePerSession: true, onceKey: "name_who", detail: NAME_WHO_DETAIL \}\)/);
assert.match(flow, /BIRTHDAY_DETAIL = \{ flow: AGE_FIRST, fields: "birthday" \}/);
assert.match(flow, /NAME_WHO_DETAIL = \{ flow: AGE_FIRST, fields: "name_who" \}/);
assert.match(account, /trackEvent\("ob_code_resend", \{ oncePerSession: true \}\)/);
assert.doesNotMatch(account, /trackEvent\("ob_code_error"[^)]*(code|email)\b[^)]*\)\s*;?\s*\n/, "the code and the address are not passed to the event");

// ---------- ob_code_verified is counted from the verify action's answer, not from a rendered component ----------
// Verifying the code sets the session cookie, so the server answers with the member page and the guest code step is
// unmounted without ever rendering step "done": an effect on that state never runs. Nothing is rendered here either.
void (async () => {
  const calls: string[] = [];
  const answers: LoginState[] = [
    { step: "code", email: "a@b.test", error: "That code is invalid or has expired.", reason: "wrong" },
    { step: "email", error: "Enter a valid email address." },
    { step: "done", email: "a@b.test" }
  ];
  const verify = onVerifiedCode<LoginState>(async () => answers.shift()!, () => calls.push("counted"));
  assert.equal((await verify({ step: "code" }, new FormData())).step, "code");
  assert.equal((await verify({ step: "code" }, new FormData())).step, "email");
  assert.equal(calls.length, 0, "a refused code is not an accepted one");
  assert.deepEqual(await verify({ step: "code" }, new FormData()), { step: "done", email: "a@b.test" }, "the answer passes through");
  assert.equal(calls.length, 1, "counted with no component mounted");
  const dropped = onVerifiedCode<LoginState>(async () => { throw new Error("offline"); }, () => calls.push("counted"));
  await assert.rejects(dropped({ step: "code" }, new FormData()));
  assert.equal(calls.length, 1, "a failed request is not an accepted code");
})();
assert.match(account, /const verifyAndCount = onVerifiedCode\(verifyCodeInline, \(\) => trackEvent\("ob_code_verified", \{ oncePerSession: true \}\)\)/);
assert.match(account, /useActionState<LoginState, FormData>\(verifyAndCount,/, "the code form submits through the counting action");
assert.equal(account.match(/trackEvent\("ob_code_verified"/g)?.length, 1, "and nowhere else, so no effect depends on the unmounted step");
// Only the code form counts: the emailed link and members never go through it.
for (const other of [flow, read("../src/app/login/actions.ts"), read("../src/app/auth/callback/route.ts")]) assert.doesNotMatch(other, /ob_code_verified/);

// ---------- The admin funnel ----------
const NOW = Date.parse("2026-12-02T10:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
let n = 0;
const sid = (i: number) => `${String(i).padStart(8, "0")}-3333-4333-8333-333333333333`;
const ev = (i: number, event: string, at: number, extra: Partial<TrafficEvent> = {}): TrafficEvent => ({ created_at: iso(at + n++), event, session_id: sid(i), variant: "noswipe", utm_campaign: null, dedupe_key: null, device: "mobile", utm_source: "instagram", country: "US", landing_path: "/", ...extra });
const STEP_ORDER = ["page_view", "get_started", "reserve_start", "ob_basics_done", "reserve_step_2", "ob_code_sent", "ob_code_verified", "reserve_step_3", "ob_apps", "ob_about", "ob_type", "ob_photos", "ob_consent", "ob_consent_ok", "onboarding_complete", "ob_pay"];
const visit = (i: number, last: string, at: number, extra: Partial<TrafficEvent> = {}) => STEP_ORDER.slice(0, STEP_ORDER.indexOf(last) + 1).map((e, k) => ev(i, e, at + k * 1000, extra));
const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 11, 2);
const events: TrafficEvent[] = [
  ...visit(1, "ob_pay", NOW - HOUR),
  // "One field first": session 1 also passed the name + who screen after the code; session 2's first screen carried the flow detail.
  ev(1, "ob_basics_done", NOW - HOUR + 7_500, { detail: { flow: "age_first", fields: "name_who" } }),
  ev(2, "ob_basics_done", NOW - 2 * HOUR + 500, { detail: { flow: "age_first", fields: "birthday" } }),
  ...visit(2, "ob_code_sent", NOW - 2 * HOUR),
  ...visit(3, "reserve_start", NOW - 3 * HOUR),
  ...visit(4, "ob_code_sent", TODAY - 3 * DAY + HOUR),              // inside 7 d, inside 14 d
  ...visit(5, "ob_photos", TODAY - 10 * DAY + HOUR),                // outside 7 d, inside 14 d
  ...visit(6, "ob_pay", TODAY - 15 * DAY),                          // outside both
  ev(2, "ob_code_error", NOW - 2 * HOUR + 30_000, { detail: { reason: "wrong" } }),
  ev(2, "ob_code_error", NOW - 2 * HOUR + 40_000, { detail: { reason: "expired" } }),
  ev(2, "ob_code_resend", NOW - 2 * HOUR + 50_000),
  ev(4, "ob_code_error", TODAY - 3 * DAY + HOUR + 30_000),          // a row with no reason (older client)
  // Bots and probes never count, however far they got:
  ...visit(7, "ob_pay", NOW - HOUR, { device: "bot" }),
  ...visit(8, "ob_pay", NOW - HOUR, { quality: "bot" }),
  ...visit(9, "ob_pay", NOW - HOUR).map((e) => ({ ...e, session_id: "00000000-3333-4333-8333-333333333333" })),
  // The 2 Dec pattern: desktop, direct, page_view + reserve_start 3 s apart, nothing else, and old enough to judge
  ev(10, "page_view", NOW - 5 * HOUR, { device: "desktop", utm_source: null, country: "SG" }), ev(10, "reserve_start", NOW - 5 * HOUR + 3_000, { device: "desktop", utm_source: null, country: "SG" }),
  ev(10, "checkout_blocked_country", NOW - 5 * HOUR + 3_500, { device: "desktop", utm_source: null, country: "SG" })
];
const model = buildTrafficModel(events, [], undefined, { nowMs: NOW });
const funnelFor = (days: number) => { const w = stepFunnelWindow(days, NOW); return stepFunnel(periodStats(model, w.from, w.to), days); };
const f7 = funnelFor(7), f14 = funnelFor(14);
const at = (f: ReturnType<typeof funnelFor>, key: string) => f.rows.find((r) => r.key === key)!;
assert.equal(at(f7, "visitors").count, 4, "7 d: sessions 1-4; session 10 is a bot, 7-9 are bots or probes, 5 is older");
assert.equal(at(f14, "visitors").count, 5, "14 d adds session 5; 6 is 15 days old");
assert.equal(at(f7, "opened").count, 4);
assert.equal(at(f7, "basicsDone").count, 3, "the name + who row of session 1 is not a second first-screen count, and a detail-less (old flow) row still counts");
assert.equal(at(f7, "youDone").count, 1, "only the name_who row");
assert.equal(at(f14, "youDone").count, 1);
assert.equal(at(f7, "codeSent").count, 3);
assert.equal(at(f7, "codeVerified").count, 1);
assert.equal(at(f7, "consentOk").count, 1);
assert.equal(at(f7, "payScreen").count, 1);
assert.equal(at(f14, "photos").count, 2);
assert.equal(at(f7, "getStarted").count, 4, "get_started");
// Order: the steps come in the order a guest meets them.
assert.deepEqual(f7.rows.map((r) => r.key), ["visitors", "getStarted", "opened", ...ANSWER_STEPS.map((s) => s.key), "payScreen"]);
const keys = f7.rows.map((r) => r.key);
for (const [a, b] of [["opened", "basicsDone"], ["basicsDone", "step2"], ["step2", "codeSent"], ["codeSent", "codeVerified"], ["codeVerified", "step3"], ["step3", "youDone"], ["youDone", "apps"], ["consent", "consentOk"], ["consentOk", "payScreen"]]) assert.ok(keys.indexOf(a) < keys.indexOf(b), `${a} before ${b}`);
// Step to step %.
assert.equal(at(f7, "codeSent").ofPrev, at(f7, "codeSent").count / at(f7, "step2").count);
assert.equal(formatRatio(at(f7, "codeVerified").ofPrev), "33.3%");
assert.equal(at(f7, "visitors").ofPrev, null);
// Code screen.
assert.deepEqual(f7.code, { resend: 1, refused: 2, byReason: { wrong: 1, expired: 1, too_many: 0, unknown: 1 } }, "visits, split by reason; a row without a reason is 'unknown'");
// Every row has a legend line.
for (const row of f7.rows) assert.ok(STEP_NOTES[row.key], `${row.key} has a legend line`);
assert.match(STEP_NOTES.getStarted, /Get started button/);
assert.match(STEP_NOTES.getStarted, /Not the same as opening onboarding/);

// Zero counts: no divide-by-zero, no NaN, a dash.
{
  const empty = periodStats(buildTrafficModel([], [], undefined, { nowMs: NOW }), stepFunnelWindow(7, NOW).from, stepFunnelWindow(7, NOW).to);
  assert.deepEqual(empty.codeSide, emptyCodeSide());
  const rows = stepFunnelRows(empty);
  for (const row of rows) {
    assert.equal(row.count, 0);
    assert.equal(row.ofPrev, null, `${row.key}: share of an empty row above is a dash`);
    assert.equal(row.ofVisitors, null);
    assert.equal(formatRatio(row.ofPrev), "–");
  }
  // Visitors but nobody past the first step, then a step with a zero row above.
  const some = periodStats(buildTrafficModel([ev(50, "page_view", NOW - HOUR)], [], undefined, { nowMs: NOW }), stepFunnelWindow(7, NOW).from, stepFunnelWindow(7, NOW).to);
  const r = stepFunnelRows(some);
  assert.equal(r[0].count, 1);
  assert.equal(r[1].ofPrev, 0, "0 of 1 is 0%, not a dash");
  assert.equal(formatRatio(r[1].ofPrev), "0.00%");
  assert.equal(r[2].ofPrev, null, "0 of 0 is a dash");
  assert.equal(formatRatio(NaN), "–");
  assert.equal(formatRatio(Infinity), "–");
  assert.equal(formatRatio(null), "–");
  assert.ok(!JSON.stringify(rows).includes("null%") && !JSON.stringify(rows).includes("NaN"));
}

// ---------- 7 d and 14 d are UTC days, on any machine zone (TZ is America/Los_Angeles above) ----------
{
  assert.equal(new Date(2026, 11, 1, 20, 0, 0).getTimezoneOffset() > 0, true, "the test machine is behind UTC");
  const w = stepFunnelWindow(7, Date.parse("2026-12-02T01:30:00Z"));
  assert.equal(iso(w.from), "2026-11-26T00:00:00.000Z");
  assert.equal(iso(stepFunnelWindow(14, Date.parse("2026-12-02T01:30:00Z")).from), "2026-11-19T00:00:00.000Z");
  assert.equal(w.from, utcWindowStart(7, Date.parse("2026-12-02T01:30:00Z")));
  // A visit one second before the window opens is out; one second after is in.
  const edge = [ev(60, "page_view", w.from - 1_000), ev(61, "page_view", w.from + 1_000)];
  const m = buildTrafficModel(edge, [], undefined, { nowMs: Date.parse("2026-12-02T01:30:00Z") });
  assert.equal(periodStats(m, w.from, w.to).totals.visitors, 1);
}

// ---------- The admin page and the legend ----------
const page = read("../src/app/admin/funnel/page.tsx");
assert.match(page, /STEP_NOTES/);
assert.match(page, /UTC days/);
assert.match(read("../src/app/admin/_components/admin-nav.tsx"), /\/admin\/funnel/);
assert.match(read("../src/app/admin/funnel/data.ts"), /includeSuspect: false/);

console.log("check-step-events: ok");
