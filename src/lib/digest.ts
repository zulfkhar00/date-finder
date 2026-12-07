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
  return [
    `📊 Daily digest, ${date} (last 24h, real traffic only)`,
    line("Page views (visitors)", (f) => f.visitors),
    line("Get started clicks", (f) => f.getStarted),
    signupsLine(signups, now),
    line("Onboarding opened", (f) => f.reserveStarts),
    ...ANSWER_STEPS.map((step) => line(`· ${step.label}`, (f) => f.steps[step.key])),
    line("Onboarding done", (f) => f.onboardingComplete),
    line(`· ${PAY_SCREEN_STEP.label}`, (f) => f.steps[PAY_SCREEN_STEP.key]),
    // Visitors outside PAID_COUNTRIES get "not available in your country" on the pay screen, never a checkout button.
    line(`· ${PAY_SCREEN_STEP.label}, their country can't pay`, (f) => f.payScreenBlocked),
    line("Checkout opened", (f) => f.checkouts),
    ...CHECKOUT_LINES.map(([label, key]) => `· ${label}: ${show(checkouts?.day[key])} (30d ${show(checkouts?.month[key])})`),
    // Until the 30-day window is past the day the browser started reporting, some opened checkouts cannot show "form loaded".
    ...(checkouts && checkouts.month.beforeTracking > 0 ? [`· Opened before these lines were tracked (Nov 20): ${checkouts.day.beforeTracking} (30d ${checkouts.month.beforeTracking})`] : []),
    line("Paid $1", (f) => f.paid),
    `Paid by ref: ${refs ?? "n/a"}`,
    ex ? `Excluded (30d): ${ex.founder} founder, ${ex.test_email} test email, ${ex.stripe_test} Stripe test checkouts, ${ex.internalSessions} internal sessions` : "Excluded: n/a"
  ].join("\n");
}
