// Stripe refusing live charges: how the error is recognised, one ops alert per 12 hours across server
// instances, and what Home says afterwards. No network: a fake Supabase and a stubbed Telegram.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { CHECKOUT_PAUSED_COPY, PAUSED_WINDOW_MS, isChargesPausedError } from "../src/lib/checkout-paused.ts";

const require = createRequire(import.meta.url);
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as never;
const Stripe = require("stripe");

// ---------- which errors count ----------
const real = new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "Your account cannot currently make live charges." });
assert.ok(isChargesPausedError(real));
assert.ok(isChargesPausedError({ code: "testmode_charges_only", message: "x" }));
assert.ok(isChargesPausedError({ code: "charges_not_enabled" }));
for (const other of [
  new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "No such price" }),
  new Stripe.errors.StripeAuthenticationError({ message: "Invalid API Key provided" }),
  new Stripe.errors.StripeConnectionError({ message: "connection error" }),
  new Error("Stripe did not return a checkout URL"), { code: "card_declined" }, null, undefined, "cannot currently make live charges"
]) assert.equal(isChargesPausedError(other), false);
assert.match(CHECKOUT_PAUSED_COPY, /paused.*saved.*nothing was charged.*email you/);
assert.doesNotMatch(CHECKOUT_PAUSED_COPY, /\$|paid spot|reserved/);

// ---------- the alert and the Home state ----------
Object.assign(process.env, { NOSWIPE_OPS_BOT_TOKEN: "test-token", NOSWIPE_OPS_CHAT_ID: "-1" });
let sends = 0, delivered = true, columnMissing = false;
globalThis.fetch = (async () => { sends += 1; return new Response("{}", { status: delivered ? 200 : 500 }); }) as typeof fetch;

type Row = { id: string; email: string; created_at: string; last_payment_error: string | null };
let table: Row[] = [];
const supabase = {
  from: () => {
    const filters: ((r: Row) => boolean)[] = [];
    let patch: Partial<Row> | null = null, newestFirst = false, max = Infinity;
    const query = {
      select: () => query,
      update: (value: Partial<Row>) => { patch = value; return query; },
      eq: (column: keyof Row, value: string) => { filters.push((r) => r[column] === value); return query; },
      gte: (column: keyof Row, value: string) => { filters.push((r) => String(r[column]) >= value); return query; },
      order: () => { newestFirst = true; return query; },
      limit: (n: number) => { max = n; return query; },
      then: (resolve: (value: unknown) => void) => {
        if (columnMissing) return resolve({ data: null, error: { code: "PGRST204" } });
        const rows = table.filter((r) => filters.every((f) => f(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        if (newestFirst) rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
        resolve({ data: rows.slice(0, max), error: null });
      }
    };
    return query;
  }
} as never;

const { savePausedInterest, recentlyPaused } = await import("../src/lib/checkout-paused-store");
const HOUR = 3_600_000;
let n = 0;
const add = (ageMs: number, email = `p${n}@example.test`): Row => {
  const r = { id: `r${++n}`, email, created_at: new Date(Date.now() - ageMs).toISOString(), last_payment_error: null };
  table.push(r);
  return r;
};
const log = console.error;
console.error = () => {};

const first = add(30 * HOUR);
await savePausedInterest(supabase, first);
assert.equal(sends, 1);
await savePausedInterest(supabase, add(29 * HOUR));
await savePausedInterest(supabase, add(19 * HOUR));
assert.equal(sends, 1, "one alert per 12 hours");
assert.ok(table.every((r) => r.last_payment_error?.startsWith("charges_paused")), "every attempt stays on the list");
await savePausedInterest(supabase, add(30 * HOUR - PAUSED_WINDOW_MS - HOUR));
assert.equal(sends, 2, "the next window alerts again");

table = []; sends = 0; delivered = false;
await savePausedInterest(supabase, add(2 * HOUR));
delivered = true;
await savePausedInterest(supabase, add(HOUR));
assert.equal(sends, 2, "an alert that did not go out is retried");

table = []; sends = 0; columnMissing = true;
await savePausedInterest(supabase, add(0));
await savePausedInterest(supabase, add(0));
assert.equal(sends, 1, "still one alert without the column");
columnMissing = false;

table = [];
add(HOUR, "a@example.test").last_payment_error = "charges_paused";
assert.equal(await recentlyPaused(supabase, "A@example.test"), true);
add(0, "a@example.test");
assert.equal(await recentlyPaused(supabase, "a@example.test"), false, "a later attempt that got through ends it");
table = [];
add(PAUSED_WINDOW_MS + HOUR, "a@example.test").last_payment_error = "charges_paused_alerted";
assert.equal(await recentlyPaused(supabase, "a@example.test"), false, "it wears off by itself");
console.error = log;

// ---------- every place that starts a checkout ----------
const { readFileSync, readdirSync } = await import("node:fs");
const callers = readdirSync(new URL("../src", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8").includes('fetch("/api/checkout"')).sort();
assert.deepEqual(callers, ["app/onboarding/flow.tsx", "components/app/resume-card.tsx"]);
for (const f of callers) assert.match(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), /result\.paused === true/, f);

const { appCopy } = await import("../src/lib/app/status-copy");
const copy = appCopy({ app: "tinder", status: "setting_up", user_paused: false, client_action_reason: null }, { paid: false, paymentsPaused: true });
assert.match(copy.text, /Payments are paused/);
assert.doesNotMatch(copy.text, /activate/i);
console.log("checkout paused checks passed");
