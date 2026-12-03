import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeFiltered } from "@/lib/bot-quality";
import { computeCheckoutReport, type CheckoutEventRow, type CheckoutReport } from "@/lib/checkout-report";
import type { DigestCheckouts } from "@/lib/digest";
import { fetchAllRows, loadInternalUserIds, RESERVATION_COLUMNS, type ReservationRow } from "@/lib/real-funnel";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

// Loads the last 30 days of funnel_events (with device / country / detail when the migration is in) and
// every reservation, then hands them to the pure report. Row contents are never logged, only codes.

const DAY = 24 * 60 * 60 * 1000;
const ACCOUNT_COLUMNS = "user_id, account_internal";
const QUALITY_COLUMNS = "id, created_at, event, session_id, dedupe_key, device, country, detail, quality, utm_source, referrer_host, in_app_source, landing_path";
const QUALITY_ACCOUNT_COLUMNS = `${QUALITY_COLUMNS}, ${ACCOUNT_COLUMNS}`;
const FULL_COLUMNS = "id, created_at, event, session_id, dedupe_key, device, country, detail";
const TRAFFIC_ONLY_COLUMNS = "id, created_at, event, session_id, dedupe_key, device, country";
const BASE_COLUMNS = "id, created_at, event, session_id, dedupe_key";

export type CheckoutPanel = CheckoutReport & {
  /** false until supabase/2026-11-20-checkout-forensics.sql is applied: only the opened / paid steps exist. */
  diagnosticsCaptured: boolean;
  /** false until a funnel row carries country or device. */
  geoCaptured: boolean;
  /** false until supabase/2026-11-22-session-quality.sql is applied. */
  qualityCaptured: boolean;
  includeSuspect: boolean;
  /** "N sessions left out (why)", null when nothing was filtered. */
  filteredNote: string | null;
};

/** The rows the report reads: the last 30 days of funnel_events, every reservation, the internal accounts. Reads only. */
async function loadCheckoutRows(supabase: SupabaseClient, now: Date) {
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  let events: CheckoutEventRow[] | null = null;
  let diagnosticsCaptured = false;
  let qualityCaptured = false;
  for (const columns of [QUALITY_ACCOUNT_COLUMNS, QUALITY_COLUMNS, FULL_COLUMNS, TRAFFIC_ONLY_COLUMNS, BASE_COLUMNS]) {
    try {
      events = await fetchAllRows<CheckoutEventRow>("funnel_events", columns, supabase, since, "created_at");
      diagnosticsCaptured = columns === FULL_COLUMNS || columns === QUALITY_COLUMNS || columns === QUALITY_ACCOUNT_COLUMNS; // the detail column exists only after the migration
      qualityCaptured = columns === QUALITY_COLUMNS || columns === QUALITY_ACCOUNT_COLUMNS;
      break;
    } catch {
      // retry with fewer columns; a real outage fails all three
    }
  }
  if (!events) throw new Error("Checkout panel: funnel_events unreadable");

  let reservations: (ReservationRow & { city?: string | null })[];
  try {
    reservations = await fetchAllRows<ReservationRow & { city?: string | null }>("reservations", `${RESERVATION_COLUMNS}, city`, supabase, null, "created_at");
  } catch {
    reservations = await fetchAllRows<ReservationRow>("reservations", RESERVATION_COLUMNS, supabase, null, "created_at");
  }

  return { events, reservations, diagnosticsCaptured, qualityCaptured, internalUserIds: await loadInternalUserIds(supabase) };
}

export async function getCheckoutPanel(now = new Date(), includeSuspect = false): Promise<CheckoutPanel> {
  const { events, reservations, diagnosticsCaptured, qualityCaptured, internalUserIds } = await loadCheckoutRows(getSupabaseAdmin(), now);
  const report = computeCheckoutReport(events, reservations, now, 30, { includeSuspect, internalUserIds });
  return { ...report, diagnosticsCaptured, geoCaptured: events.some((e) => Boolean(e.country || e.device)), qualityCaptured, includeSuspect, filteredNote: describeFiltered(report.filteredSessions) };
}

/**
 * The digest's lines under "Checkout opened", from the same report and exclusions as the panel above. Null (shown as
 * n/a) when a read fails, or without the detail column, where Stripe test-mode failures cannot be told apart.
 */
export async function loadDigestCheckouts(supabase: SupabaseClient, now = new Date()): Promise<DigestCheckouts | null> {
  try {
    const { events, reservations, diagnosticsCaptured, internalUserIds } = await loadCheckoutRows(supabase, now);
    if (!diagnosticsCaptured) return null;
    const signals = (days: number) => computeCheckoutReport(events, reservations, now, days, { internalUserIds }).signals;
    return { day: signals(1), month: signals(30) };
  } catch {
    return null;
  }
}
