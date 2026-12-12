// The per-step onboarding events added for the honest funnel, and what each may carry. Pure: shared by the
// browser, /api/event, the admin funnel and the tests.
//
//   ob_basics_done   the first screen was accepted and the visitor moved on. "One field first" (detail.flow =
//                    "age_first"): the first screen asks only the birthday (detail.fields = "birthday"); name and
//                    "who" come right after the email code, and the same event is recorded again for that screen
//                    (detail.fields = "name_who", its own dedupe key). Rows from before carry no detail: the old
//                    one-screen basics (name + birthday + who).
//   ob_code_verified the emailed code checked out (the account exists and the visitor is signed in)
//   ob_code_error    a code was refused; detail.reason is one of CODE_ERROR_REASONS, never the code
//   ob_code_resend   "Resend code" was pressed
//   ob_consent_ok    the consent box was ticked and accepted (ob_consent = the screen was shown)
//
// Each is recorded once per funnel session (the browser guards it, and /api/event stores a dedupe key per
// session, so a second tab, cleared storage or a replay still records once). No email, code or name is ever
// sent: the only payload besides the session id and the attribution hints is the reason token.

export const ONBOARDING_ONCE_EVENTS = ["ob_basics_done", "ob_code_verified", "ob_code_error", "ob_code_resend", "ob_consent_ok"] as const;
export type OnboardingOnceEvent = (typeof ONBOARDING_ONCE_EVENTS)[number];

export const isOnboardingOnceEvent = (event: string): event is OnboardingOnceEvent => (ONBOARDING_ONCE_EVENTS as readonly string[]).includes(event);

/** Why a code was refused. "expired" = the code was older than its lifetime; "too_many" = the sign-in provider rate-limited us. */
export const CODE_ERROR_REASONS = ["wrong", "expired", "too_many"] as const;
export type CodeErrorReason = (typeof CODE_ERROR_REASONS)[number];

export const isCodeErrorReason = (value: unknown): value is CodeErrorReason => typeof value === "string" && (CODE_ERROR_REASONS as readonly string[]).includes(value);

/** The stored detail of an ob_code_error: the reason token only (anything else the browser sent is dropped). */
export function cleanCodeErrorDetail(value: unknown): { reason?: CodeErrorReason } {
  const reason = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).reason : undefined;
  return isCodeErrorReason(reason) ? { reason } : {};
}

/**
 * Runs `onVerified` when a verify action answers "done", from the action's own answer. It cannot be an effect on
 * that answer: verifying sets the session cookie, the server replies with the member page, and the guest code step
 * is unmounted without ever rendering "done". The members, and anyone who used the emailed link, never come here.
 */
export function onVerifiedCode<S extends { step: string }>(verify: (prev: S, formData: FormData) => Promise<S>, onVerified: () => void) {
  return async (prev: S, formData: FormData): Promise<S> => {
    const next = await verify(prev, formData);
    if (next.step === "done") onVerified();
    return next;
  };
}

/** Which screen an ob_basics_done belongs to. "birthday" = the first screen, "name_who" = the one after the email code. */
export const BASICS_FIELDS = ["birthday", "name_who"] as const;
export type BasicsFields = (typeof BASICS_FIELDS)[number];
export const BASICS_FLOW = "age_first";
export type BasicsDetail = { flow: typeof BASICS_FLOW; fields: BasicsFields };

export const isBasicsFields = (value: unknown): value is BasicsFields => typeof value === "string" && (BASICS_FIELDS as readonly string[]).includes(value);

/** The stored detail of an ob_basics_done: the two tokens above, anything else the browser sent is dropped. */
export function cleanBasicsDetail(value: unknown): BasicsDetail | Record<string, never> {
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return v.flow === BASICS_FLOW && isBasicsFields(v.fields) ? { flow: BASICS_FLOW, fields: v.fields } : {};
}

/** One row per session per event (per reason for ob_code_error, per screen for the name_who ob_basics_done; the first screen keeps the old key). */
export function onboardingDedupeKey(event: OnboardingOnceEvent, sessionId: string, part?: CodeErrorReason | BasicsFields): string {
  if (event === "ob_code_error") return `${event}:${sessionId}:${part ?? "unknown"}`;
  if (event === "ob_basics_done" && part === "name_who") return `${event}:name_who:${sessionId}`;
  return `${event}:${sessionId}`;
}

/** Maps a sign-in provider error to a reason. Supabase answers a wrong and an expired token alike (otp_expired), so "expired" is decided by the browser from the code's age (see refineCodeError). */
export function codeErrorReason(error: { code?: string | null; status?: number | null } | null | undefined): CodeErrorReason {
  const code = (error?.code ?? "").toLowerCase();
  if (error?.status === 429 || code.includes("rate_limit") || code.includes("too_many")) return "too_many";
  return "wrong";
}

/** A code refused after its lifetime is "expired" whatever the provider said; too_many stays too_many. */
export function refineCodeError(reason: CodeErrorReason, sentAtMs: number | null, nowMs: number, ttlMs: number): CodeErrorReason {
  if (reason === "too_many" || sentAtMs === null) return reason;
  return nowMs - sentAtMs >= ttlMs ? "expired" : reason;
}
