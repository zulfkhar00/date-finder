import type { CheckoutSignals } from "@/lib/checkout-report";
import { ANSWER_STEPS, PAY_SCREEN_STEP } from "@/lib/onboarding-funnel";
import type { RealFunnel } from "@/lib/real-funnel";
import type { SignupStats } from "@/lib/signups";

// The text of the daily ops digest. Pure: every input may be null (that query failed) and shows as
// "n/a" without touching the other lines, so one broken table never blanks or zeroes the whole digest.

const show = (value: number | undefined) => (value === undefined ? "n/a" : String(value));

function shortDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(new Date(iso));
}

export function signupsLine(signups: SignupStats | null, now: Date): string {
  const label = "Confirmed signups (first email confirmation)";
  if (!signups) return `${label}: n/a`;
  if (!signups.captureSince) return `${label}: n/a (not tracked yet)`;
  // Windows that start before tracking did are partial: say so instead of presenting a low count as the truth.
  const month = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const capture = Date.parse(signups.captureSince);
  const note = capture > month ? ` (counted since ${shortDate(signups.captureSince)})` : "";
  return `${label}: ${signups.day} (30d ${signups.month})${note}`;
}

const leftOut = (f: RealFunnel | null) => (f ? `${f.qualityFiltered.bot} bot, ${f.qualityFiltered.suspect} suspect` : "n/a");

const TOP_COUNTRIES = 5;

/** "XX 9, YY 5, other 3": the largest countries first, the rest summed. Empty when nothing was blocked. */
function countryList(counts: Record<string, number>): string {
  const sorted = Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const other = sorted.slice(TOP_COUNTRIES).reduce((sum, [, count]) => sum + count, 0);
  return [...sorted.slice(0, TOP_COUNTRIES).map(([code, count]) => `${code} ${count}`), ...(other ? [`other ${other}`] : [])].join(", ");
}

export type DigestCheckouts = { day: CheckoutSignals; month: CheckoutSignals };

/** What happened to the checkouts opened in each window (the /admin Checkout panel's report). */
const CHECKOUT_LINES: [string, keyof CheckoutSignals][] = [
  ["Payment form loaded", "formLoaded"],
  ["Payment form error", "formError"],
  ["Pay pressed", "payPressed"],
  ["Payment error or failed", "paymentFailed"],
  ["Closed without paying", "closedUnpaid"]
];

export function buildDigestText(input: { now: Date; day: RealFunnel | null; month: RealFunnel | null; checkouts?: DigestCheckouts | null; signups: SignupStats | null; refs: string | null }): string {
  const { now, day, month, checkouts, signups, refs } = input;
  const line = (label: string, pick: (f: RealFunnel) => number) => `${label}: ${show(day ? pick(day) : undefined)} (30d ${show(month ? pick(month) : undefined)})`;
  const date = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" }).format(now);
  const ex = month?.excluded;
  const blockedCountries = month ? countryList(month.payScreenBlockedCountries) : "";
  return [
    `📊 Daily digest, ${date} (last 24h, real traffic only)`,
    line("Page views (visitors)", (f) => f.visitors),
    line("Get started clicks", (f) => f.getStarted),
    signupsLine(signups, now),
    line("Onboarding opened", (f) => f.reserveStarts),
    ...ANSWER_STEPS.map((step) => line(`· ${step.label}`, (f) => f.steps[step.key])),
    line("Onboarding done", (f) => f.onboardingComplete),
    line(`· ${PAY_SCREEN_STEP.label}`, (f) => f.steps[PAY_SCREEN_STEP.key]),
    line(`· ${PAY_SCREEN_STEP.label}, country notice and no recorded checkout`, (f) => f.payScreenBlocked),
    ...(blockedCountries ? [`· Blocked countries (30d): ${blockedCountries}`] : []),
    line("Checkout opened", (f) => f.checkouts),
    ...CHECKOUT_LINES.map(([label, key]) => `· ${label}: ${show(checkouts?.day[key])} (30d ${show(checkouts?.month[key])})`),
    // Browser signals were unavailable on these sessions. Successful payment can still imply a loaded form.
    ...(checkouts && checkouts.month.beforeTracking > 0 ? [`· Opened before browser tracking (Nov 20): ${checkouts.day.beforeTracking} (30d ${checkouts.month.beforeTracking})`] : []),
    line("Paid $1", (f) => f.paid),
    `Paid by ref: ${refs ?? "n/a"}`,
    // Not in any line above. Kept in funnel_events; /admin adds the unclear ones back with its "suspect" toggle.
    `Left out as automated or unclear: ${leftOut(day)} (30d ${leftOut(month)})`,
    ex ? `Excluded (30d): ${ex.founder} founder, ${ex.test_email} test email, ${ex.stripe_test} Stripe test checkouts, ${ex.internalSessions} internal sessions` : "Excluded: n/a"
  ].join("\n");
}
