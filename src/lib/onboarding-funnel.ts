// The screens between "Onboarding opened" and "Checkout opened", in the order a new guest meets them, with the
// funnel event that records each one (all sent by src/app/onboarding). The digest and /admin read this one
// list, so they count and name the same steps. Pure: no I/O.
//
// Who can fire what: the email screen and the code only exist for guests. The apps..consent screens and the
// pay screen are only recorded once signed in. "Opened onboarding" counts both, including members coming back.

/** Between "Onboarding opened" and "Onboarding done". */
export const ANSWER_STEPS = [
  { key: "basicsDone", event: "ob_basics_done", label: "First screen accepted (birthday)" },
  { key: "step2", event: "reserve_step_2", label: "Email screen (guests)" },
  { key: "codeSent", event: "ob_code_sent", label: "Code sent (guests)" },
  { key: "codeVerified", event: "ob_code_verified", label: "Code accepted (guests)" },
  { key: "step3", event: "reserve_step_3", label: "Signed in with code" },
  // The same event as the first screen, told apart by detail.fields = "name_who" (see stepOf). Only recorded since "one field first".
  { key: "youDone", event: "ob_basics_done", label: "Name + who accepted (after the code)" },
  { key: "apps", event: "ob_apps", label: "Apps screen" },
  { key: "about", event: "ob_about", label: "About screen" },
  { key: "type", event: "ob_type", label: "Type screen" },
  { key: "photos", event: "ob_photos", label: "Photos screen" },
  { key: "consent", event: "ob_consent", label: "Consent screen" },
  { key: "consentOk", event: "ob_consent_ok", label: "Consent accepted" }
] as const;

/** Side events of the code screen, not steps: how many sessions hit each. ob_code_error is split by detail.reason. */
export const CODE_SIDE_EVENTS = [
  { event: "ob_code_resend", label: "Asked for another code" },
  { event: "ob_code_error", label: "Code refused" }
] as const;

/** Between "Onboarding done" and "Checkout opened". Also shown to visitors whose country cannot pay (they get a notice there). */
export const PAY_SCREEN_STEP = { key: "payScreen", event: "ob_pay", label: "Pay screen" } as const;

export type StepKey = (typeof ANSWER_STEPS)[number]["key"] | typeof PAY_SCREEN_STEP.key;

export const STEP_KEYS: readonly StepKey[] = [...ANSWER_STEPS.map((s) => s.key), PAY_SCREEN_STEP.key];

// youDone shares its event with basicsDone, so it is not in this map: stepOf tells them apart by the detail.
const BY_EVENT: ReadonlyMap<string, StepKey> = new Map([...ANSWER_STEPS, PAY_SCREEN_STEP].filter((s) => s.key !== "youDone").map((s) => [s.event, s.key]));

/**
 * The step an event records, or undefined for any other event. `detail` only matters for ob_basics_done: the
 * name + who screen (detail.fields "name_who") is its own step; every other ob_basics_done (the first screen,
 * and every row from before "one field first", which carry no detail) is the first one.
 */
export function stepOf(event: string, detail?: { fields?: unknown } | null): StepKey | undefined {
  if (event === "ob_basics_done" && detail?.fields === "name_who") return "youDone";
  return BY_EVENT.get(event);
}

/** One value per step. */
export function perStep<T>(value: (key: StepKey) => T): Record<StepKey, T> {
  return Object.fromEntries(STEP_KEYS.map((key) => [key, value(key)])) as Record<StepKey, T>;
}
