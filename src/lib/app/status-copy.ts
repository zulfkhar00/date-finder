// What a client reads about each of their apps: the real status, what happens next, and who acts. Pure, so
// scripts/check-fulfilment.ts can test every state. No fake activity and no promised match or date counts.
import { APP_LABELS, effectiveStatus, isActiveStatus, type AppAccountRow } from "./domain";

export const START_WITHIN_HOURS = 72;
export type Actor = "you" | "us" | "nobody";
export type AppCopy = {
  /** The pill: Setting up, Needs you, Active, Paused, Closed. */
  label: string;
  tone: "lime" | "coral" | "grey";
  /** One or two plain sentences: where it stands and what happens next. */
  text: string;
  /** Who has to act next. */
  actor: Actor;
};

export type CopyContext = {
  /** A paid reservation exists. Until then the team has not been asked to start. */
  paid: boolean;
  /** Paid service is not offered in the client's country (free tools still work). Only false when the server knows; undefined reads as offered. */
  paidOffered?: boolean;
  /** A takedown report put the account on hold. It overrides whatever the team set. */
  hold?: "paused" | "closed" | null;
  /** Hours since the wait started (the later of finishing onboarding and paying). Only used to be honest about a late start. */
  hoursWaiting?: number | null;
  /** The last checkout attempt found Stripe not taking charges: do not ask the person to activate. */
  paymentsPaused?: boolean;
};

export function appCopy(account: Pick<AppAccountRow, "app" | "status" | "user_paused" | "client_action_reason">, ctx: CopyContext): AppCopy {
  const name = APP_LABELS[account.app];
  if (ctx.hold === "closed") return { label: "Closed", tone: "grey", actor: "nobody", text: `Closed after a report. Nothing runs on your ${name}. The notice above says how to appeal.` };
  if (ctx.hold === "paused") return { label: "Paused", tone: "grey", actor: "nobody", text: `Paused after a report. Nothing runs on your ${name} until it is resolved. The notice above says how to appeal.` };
  if (account.user_paused) return { label: "Paused", tone: "grey", actor: "you", text: `You paused ${name}. Nothing is sent for you. Resume it when you are ready.` };
  const status = effectiveStatus(account);
  if (status === "needs_client_action") {
    const reason = account.client_action_reason?.trim();
    return { label: "Needs you", tone: "coral", actor: "you", text: `We need something from you: ${reason || "open Profile to see what is missing"}${reason && /[.!?]$/.test(reason) ? "" : "."} We continue as soon as you have done it.` };
  }
  if (isActiveStatus(status)) return { label: "Running", tone: "lime", actor: "us", text: `NoSwipe is running your ${name}.` };
  if (status === "paused") return { label: "Paused", tone: "grey", actor: "nobody", text: `Paused by our team. Nothing is sent for you on ${name}. Email support@noswipe.app if you did not expect this.` };
  if (status === "closed") return { label: "Closed", tone: "grey", actor: "nobody", text: `Closed. Nothing runs on your ${name}. Email support@noswipe.app if you want it opened again.` };
  // setting_up: nothing runs yet (the retired awaiting_login reads as setting_up)
  if (!ctx.paid && ctx.paidOffered === false) return { label: "Not available yet", tone: "grey", actor: "nobody", text: `Running your ${name} for you is a paid service and it isn't offered in your country yet, so nothing runs on it. Your starter pack and reply helper still work.` };
  if (!ctx.paid && ctx.paymentsPaused) return { label: "Not started", tone: "grey", actor: "nobody", text: `Payments are paused for the moment, so ${name} has not started. We’ll email you when payments open.` };
  if (!ctx.paid) return { label: "Not started", tone: "coral", actor: "you", text: `Waiting for you to activate NoSwipe. We start within ${START_WITHIN_HOURS} hours after.` };
  if ((ctx.hoursWaiting ?? 0) > START_WITHIN_HOURS) return { label: "Setting up", tone: "coral", actor: "us", text: `We're creating your ${name} profile. This is taking longer than the ${START_WITHIN_HOURS} hours we said. Email support@noswipe.app if you want an update.` };
  return { label: "Setting up", tone: "coral", actor: "us", text: `We're creating your ${name} profile. A person on our team will start within ${START_WITHIN_HOURS} hours.` };
}
