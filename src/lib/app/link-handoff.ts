// The emailed sign-in link usually opens in a new tab, which has none of the first tab's sessionStorage. When a code
// is requested, the first answers and the funnel session id are left in localStorage for the address that asked, for no
// longer than the link works. Only the same browser can pick them up. No window access: the storage objects are passed
// in, so scripts/check-link-handoff.ts can run it. Callers catch: storage can be blocked and then throws.
import { draftFrom, type Draft } from "@/lib/app/draft";
import { AGE_FIRST, GUEST_KEY, PENDING_CODE_KEY, PENDING_CODE_TTL_MS, basicsBlank, basicsOf, parseGuestSaved, type Basics } from "@/lib/app/onboarding-flow";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type Handoff = { email: string; sid: string; at: number; d: Basics };

export const HANDOFF_KEY = "ns_ob_link";
/** The link and code in the email expire after an hour. */
export const HANDOFF_TTL_MS = PENDING_CODE_TTL_MS;
/** No second email goes to an address this soon (sign-in-code.ts), so a repeat request keeps the first one's time. */
const SAME_SEND_MS = 45_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function dropHandoff(local: Store) {
  local.removeItem(HANDOFF_KEY);
}

/** The pending handoff, or null. Anything expired or not of the expected shape is deleted on sight. */
export function readHandoff(local: Store, now = Date.now()): Handoff | null {
  const raw = local.getItem(HANDOFF_KEY);
  if (raw === null) return null;
  const answers = parseGuestSaved(raw);
  if (answers) {
    const { email, sid, at } = JSON.parse(raw) as { email?: unknown; sid?: unknown; at?: unknown };
    if (typeof email === "string" && email.includes("@") && typeof sid === "string" && UUID.test(sid) && typeof at === "number" && now - at >= 0 && now - at < HANDOFF_TTL_MS) {
      return { email, sid, at, d: basicsOf(answers.d) };
    }
  }
  dropHandoff(local);
  return null;
}

/** Called when a sign-in email has been requested for `email` from a tab that holds guest answers. */
export function saveHandoff(session: Store, local: Store, email: string, sid: string, now = Date.now()) {
  const saved = parseGuestSaved(session.getItem(GUEST_KEY));
  if (!saved || basicsBlank(basicsOf(saved.d))) return;
  const previous = readHandoff(local, now);
  const at = previous && sameAddress(previous.email, email) && now - previous.at < SAME_SEND_MS ? previous.at : now;
  local.setItem(HANDOFF_KEY, JSON.stringify({ email, sid, at, d: basicsOf(saved.d) } satisfies Handoff));
}

/** The guest changed an answer after asking for the code. Only this tab's own, still pending handoff is touched. */
export function refreshHandoff(local: Store, sid: string, d: Draft, now = Date.now()) {
  const pending = readHandoff(local, now);
  if (pending?.sid === sid) local.setItem(HANDOFF_KEY, JSON.stringify({ ...pending, d: basicsOf(d) } satisfies Handoff));
}

function pendingCodeAddress(session: Store): string | null {
  try {
    const email = (JSON.parse(session.getItem(PENDING_CODE_KEY) ?? "null") as { email?: unknown } | null)?.email;
    return typeof email === "string" ? email : null;
  } catch { return null; }
}

/**
 * Run in a tab that is now signed in as `email`, before it reads its guest answers.
 * - Answers in a tab that asked for a code for another address are not this account's: they are removed.
 * - A handoff for another address is left alone. One for this address is used up here.
 * - A tab with answers of its own keeps them. Otherwise the answers move into this tab (only for a still blank
 *   profile) and the funnel session id to continue is returned.
 */
export function receiveHandoff(session: Store, local: Store, email: string, blankProfile: boolean, now = Date.now()): string | null {
  const asked = pendingCodeAddress(session);
  if (asked !== null && !sameAddress(asked, email)) {
    session.removeItem(GUEST_KEY);
    session.removeItem(PENDING_CODE_KEY);
  }
  const pending = readHandoff(local, now);
  if (!pending || !sameAddress(pending.email, email)) return null;
  dropHandoff(local);
  const own = parseGuestSaved(session.getItem(GUEST_KEY));
  if (own && !basicsBlank(basicsOf(own.d))) return null;
  // step 1: the email screen, which is how far the tab that asked for the code had got.
  if (blankProfile) session.setItem(GUEST_KEY, JSON.stringify({ d: { ...draftFrom(null, null, []), ...pending.d }, step: 1, flow: AGE_FIRST }));
  else session.removeItem(GUEST_KEY);
  return pending.sid;
}
