// The onboarding funnel in step order, for the admin "Onboarding steps" table. Pure: it only reshapes the
// PeriodStats the Traffic page already computes (bots, suspect sessions, founders, probes and test checkouts are
// already left out there), so this table and the rest of /admin agree. No I/O.
import { ANSWER_STEPS, PAY_SCREEN_STEP, type StepKey } from "@/lib/onboarding-funnel";
import { REPORT_WINDOWS, utcWindowStart } from "@/lib/bot-quality";
import type { CodeSide, PeriodStats } from "@/lib/traffic-report";

export type StepFunnelRow = {
  key: string;
  label: string;
  count: number;
  /** count / the row before, 0..1; null when the row before is 0 (or this is the first row): shown as a dash, never a divide by zero. */
  ofPrev: number | null;
  /** count / visitors, 0..1; null when there are no visitors. */
  ofVisitors: number | null;
  /** One line of what the step is, for the legend. */
  note: string;
};

export type StepFunnel = { days: number; fromMs: number; toMs: number; rows: StepFunnelRow[]; code: CodeSide };

/**
 * What each step means. get_started is the one that was unclear: it is recorded when a visitor clicks any
 * "Get started" button (src/components/cta-link.tsx), NOT when onboarding opens (that is reserve_start), so
 * it can be lower than "Opened onboarding" (other links lead to /onboarding too) and is never "the visit started".
 */
export const STEP_NOTES: Record<string, string> = {
  visitors: "A visit that loaded a page (page_view), once per tab session.",
  getStarted: "get_started: the visitor clicked a Get started button (the shared CtaLink). Not the same as opening onboarding; other links reach /onboarding too.",
  opened: "reserve_start: the onboarding page (first screen) was shown.",
  basicsDone: "ob_basics_done: the first screen was accepted. From the \"one field first\" release (detail.flow = age_first) that is the birthday only; before it, name + birthday + who on one screen.",
  step2: "reserve_step_2: the email screen was shown (guests only).",
  codeSent: "ob_code_sent: an email address was entered and a code was sent.",
  codeVerified: "ob_code_verified: the emailed code was accepted.",
  step3: "reserve_step_3: signed in (also set when the emailed link is opened in another tab).",
  youDone: "ob_basics_done with detail.fields = name_who: the name + who-you-want screen right after the code was accepted (optional; Skip counts as not accepted). Empty before the \"one field first\" release.",
  apps: "ob_apps: the apps screen was shown.",
  about: "ob_about: the about-you screen was shown.",
  type: "ob_type: the type screen was shown.",
  photos: "ob_photos: the photos screen was shown.",
  consent: "ob_consent: the consent screen was shown.",
  consentOk: "ob_consent_ok: the consent box was accepted.",
  payScreen: "ob_pay: the activation (pay) screen was shown."
};

/** Rows in the order a guest meets them. Counts come from `stats` (one period of the Traffic model). */
export function stepFunnelRows(stats: PeriodStats): StepFunnelRow[] {
  const t = stats.totals;
  const seq: { key: string; label: string; count: number }[] = [
    { key: "visitors", label: "Visited", count: t.visitors },
    { key: "getStarted", label: "Clicked Get started", count: t.getStarted },
    { key: "opened", label: "Opened onboarding", count: t.opened },
    ...[...ANSWER_STEPS, PAY_SCREEN_STEP].map((s) => ({ key: s.key as StepKey, label: s.label, count: stats.screens[s.key as StepKey] }))
  ];
  return seq.map((row, i) => {
    const prev = i === 0 ? null : seq[i - 1].count;
    return {
      ...row,
      ofPrev: prev === null || prev === 0 ? null : row.count / prev,
      ofVisitors: t.visitors === 0 ? null : row.count / t.visitors,
      note: STEP_NOTES[row.key] ?? ""
    };
  });
}

/** The funnel over the last `days` UTC calendar days, today included (so 7 d = today plus the six UTC days before it). */
export function stepFunnel(stats: PeriodStats, days: number): StepFunnel {
  return { days, fromMs: stats.fromMs, toMs: stats.toMs, rows: stepFunnelRows(stats), code: stats.codeSide };
}

/** The window the admin funnel uses for `days`: [UTC midnight (days - 1) days ago, now]. Independent of the server's time zone. */
export function stepFunnelWindow(days: (typeof REPORT_WINDOWS)[number] | number, nowMs: number): { from: number; to: number } {
  return { from: utcWindowStart(days, nowMs), to: nowMs + 1 };
}

/** "12.5%" or "–" for a missing ratio. */
export function formatRatio(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "–";
  const pct = ratio * 100;
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}
