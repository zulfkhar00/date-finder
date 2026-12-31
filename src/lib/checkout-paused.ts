// Stripe can stop an account from taking live charges (a review, a restricted category). That is not a fault of
// this visitor or of this request, and retrying at once will not help: checkout answers { paused: true }, the
// reservation stays on the list, and nothing needs switching back when Stripe allows charges again, because
// every attempt still asks Stripe.

/** Heading and body of the paused screen. */
export const CHECKOUT_PAUSED_TITLE = "Payments are paused";
export const CHECKOUT_PAUSED_COPY = "Payments are paused for the moment. Your place is saved and nothing was charged. We’ll email you when payments open.";
export const CHECKOUT_PAUSED_CONTINUE = "Continue to my home";
export const CHECKOUT_PAUSED_RECHECK = "Check again";

// reservations.last_payment_error marks. Both start with PAUSED_MARK, so
// `last_payment_error like 'charges_paused%'` lists everyone to email.
export const PAUSED_MARK = "charges_paused";
export const PAUSED_ALERTED_MARK = "charges_paused_alerted";

/** How long one ops alert covers, and how long Home keeps saying "paused" after an attempt. */
export const PAUSED_WINDOW_MS = 12 * 60 * 60 * 1000;

const PAUSED_CODES: ReadonlySet<string> = new Set(["testmode_charges_only", "charges_not_enabled"]);
const PAUSED_MESSAGE = /cannot (currently )?make live charges/i;

/** True only for Stripe saying this account may not take live charges. Everything else is an ordinary failure. */
export function isChargesPausedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code === "string" && PAUSED_CODES.has(code)) return true;
  return typeof message === "string" && PAUSED_MESSAGE.test(message);
}
