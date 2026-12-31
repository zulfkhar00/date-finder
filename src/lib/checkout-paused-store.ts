import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PAUSED_ALERTED_MARK, PAUSED_MARK, PAUSED_WINDOW_MS } from "@/lib/checkout-paused";
import { isBeaten } from "@/lib/checkout-rival";
import { opsConfigured, sendOps } from "@/lib/ops-notify";

export const PAUSED_ALERT_TEXT = "Payments are paused: Stripe is not letting the account take live charges, so people are saved on the list without paying. There is nothing to switch, checkout works again by itself once Stripe allows charges.";

// Only used when the database cannot hold the claim; per server instance.
let alertedAt = 0;

/**
 * Keeps an attempt that hit the pause on the list (reservations.last_payment_error) and posts one ops alert per
 * 12 hours. The claim lives in the database, so several server instances still send one. Never throws.
 */
export async function savePausedInterest(supabase: SupabaseClient, reservation: { id: string; created_at: string }): Promise<void> {
  try {
    const mark = async (value: string) => (await supabase.from("reservations").update({ last_payment_error: value }).eq("id", reservation.id)).error;
    let error = await mark(PAUSED_MARK);
    if (!opsConfigured()) return;
    const since = new Date(Date.parse(reservation.created_at) - PAUSED_WINDOW_MS).toISOString();
    let claimed = false;
    if (!error) error = await mark(PAUSED_ALERTED_MARK);
    if (!error) {
      const { data, error: readError } = await supabase.from("reservations").select("id, created_at").eq("last_payment_error", PAUSED_ALERTED_MARK).gte("created_at", since);
      if (!readError) {
        if (isBeaten(reservation, data ?? [])) { await mark(PAUSED_MARK); return; }
        claimed = true;
      }
    }
    if (!claimed) {
      if (Date.now() - alertedAt < PAUSED_WINDOW_MS) return;
      alertedAt = Date.now();
    }
    // Not delivered: give the claim back so the next attempt tries again.
    if (!(await sendOps("errors", `⚠️ ${PAUSED_ALERT_TEXT}`))) {
      alertedAt = 0;
      if (claimed) await mark(PAUSED_MARK);
    }
  } catch (cause) {
    console.error("Paused checkout could not be noted", cause instanceof Error ? cause.name : "unknown error");
  }
}

/** True when the newest reservation for this email hit the pause in the last 12 hours. Unreadable = false. */
export async function recentlyPaused(supabase: SupabaseClient, email: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("reservations").select("created_at, last_payment_error").eq("email", email.toLowerCase()).order("created_at", { ascending: false }).limit(1);
    const latest = data?.[0] as { created_at: string; last_payment_error: string | null } | undefined;
    if (error || !latest?.last_payment_error?.startsWith(PAUSED_MARK)) return false;
    return Date.now() - Date.parse(latest.created_at) < PAUSED_WINDOW_MS;
  } catch {
    return false;
  }
}
