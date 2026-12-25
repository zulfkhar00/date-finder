// Retry safety for /api/checkout. A person who backs out of the payment screen, double-taps, or
// comes back later should land on the SAME open Stripe session, not get a second reservation row and
// a second session. A new session is only allowed once every earlier one is known to be unpayable:
// when that cannot be established, nothing is opened. Pure logic over injected dependencies.

/** Stripe keeps a Checkout Session open for 24 hours. Stop reusing a little earlier. */
export const REUSE_WINDOW_MS = 23 * 60 * 60 * 1000;
/** Looked up past the 24 hours, so a session too old to reuse but still open is closed first. */
export const LOOKUP_WINDOW_MS = 25 * 60 * 60 * 1000;

export type PendingReservation = { id: string; stripe_checkout_session_id: string | null; created_at: string };
export type SessionLike = { id: string; status?: string | null; payment_status?: string | null; url?: string | null; client_secret?: string | null };

export type ReuseDeps<S extends SessionLike, R> = {
  /** Pending reservations for the email, newest first. */
  findPending: (email: string, since: string) => Promise<PendingReservation[]>;
  retrieve: (sessionId: string) => Promise<S>;
  /** Closes an open session. Must throw if Stripe did not close it (for example, it was just paid). */
  expire: (sessionId: string) => Promise<unknown>;
  /** Marks a reservation whose Stripe session ended unpaid as expired. */
  markExpired: (reservationId: string) => Promise<void>;
  /** Builds the client response, throws when the session cannot serve this client (wrong mode, no secret). */
  respond: (session: S) => R;
  now?: () => number;
};

export type ReuseResult<R> =
  | { kind: "reuse"; reservationId: string; sessionId: string; response: R }
  | { kind: "paid" }
  /** Safe to create a session. `replaced`: an open one was closed to make room. */
  | { kind: "new"; replaced: boolean }
  /** An earlier session might still be payable: do not create another. */
  | { kind: "unknown" };

/** `replaceSessionId`: the visitor's payment page for this session did not load, so close it instead of handing it back. */
export async function reuseOpenCheckout<S extends SessionLike, R>(deps: ReuseDeps<S, R>, email: string, replaceSessionId?: string | null): Promise<ReuseResult<R>> {
  const now = deps.now ? deps.now() : Date.now();
  let candidates: PendingReservation[];
  try {
    candidates = await deps.findPending(email, new Date(now - LOOKUP_WINDOW_MS).toISOString());
  } catch {
    return { kind: "unknown" };
  }
  let replaced = false;
  for (const candidate of candidates.slice(0, 5)) {
    if (!candidate.stripe_checkout_session_id) continue;
    let session: S;
    try {
      session = await deps.retrieve(candidate.stripe_checkout_session_id);
    } catch (error) {
      // Stripe has no such session on this account (a key or mode change): nothing there can be paid.
      if ((error as { code?: unknown } | null)?.code === "resource_missing") continue;
      return { kind: "unknown" };
    }
    if (session.status === "open") {
      if (session.id !== replaceSessionId && now - Date.parse(candidate.created_at) < REUSE_WINDOW_MS) {
        try {
          return { kind: "reuse", reservationId: candidate.id, sessionId: session.id, response: deps.respond(session) };
        } catch {
          // cannot serve this client: close it below
        }
      }
      try {
        await deps.expire(session.id);
      } catch {
        return { kind: "unknown" };
      }
      replaced = true;
      await deps.markExpired(candidate.id).catch(() => undefined);
      continue;
    }
    if (session.status === "complete") {
      if (session.payment_status === "paid" || session.payment_status === "no_payment_required") return { kind: "paid" };
      continue;
    }
    if (session.status === "expired") await deps.markExpired(candidate.id).catch(() => undefined);
  }
  return { kind: "new", replaced };
}
