// Browser side of the bot filter: cheap, local observations about the visit, reduced to the tokens in
// bot-quality.ts (webdriver, headless_hint, no_languages, never_visible, no_interaction). Nothing here is
// stored, fingerprinted or sent beyond those tokens, and nothing here can throw: a browser that blocks any of
// it simply reports less. Whether a visit is a bot is decided on the server, and only when two signal families agree.
import { clientSignals, type ClientProbe, type Signal } from "@/lib/bot-quality";

let watching = false;
let interacted = false;
let everVisible = false;

const INTERACTION_EVENTS = ["pointerdown", "pointermove", "mousedown", "touchstart", "touchmove", "keydown", "scroll", "wheel"] as const;

/** Starts remembering whether the page was ever shown and ever touched. Idempotent; a no-op outside a browser. */
export function watchPresence(): void {
  if (watching || typeof window === "undefined" || typeof document === "undefined") return;
  watching = true;
  try {
    everVisible = document.visibilityState === "visible";
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") everVisible = true; }, { passive: true });
    const touched = () => { interacted = true; };
    // Capture + passive: sees the event before any handler, never blocks scrolling. Mobile Safari has no pointer
    // events on old versions, so touch and scroll are listened to as well.
    for (const name of INTERACTION_EVENTS) window.addEventListener(name, touched, { passive: true, capture: true, once: true });
  } catch {
    // listeners unavailable: the probe below reports nothing about presence
  }
}

/** The browser's current probe. Fields the browser will not give are left undefined, which is never a signal. */
export function readProbe(): ClientProbe {
  const probe: ClientProbe = {};
  try {
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav) {
      probe.webdriver = nav.webdriver === true;
      probe.userAgent = typeof nav.userAgent === "string" ? nav.userAgent : undefined;
      const langs = (nav as { languages?: unknown }).languages;
      if (Array.isArray(langs) || (langs && typeof (langs as ArrayLike<string>).length === "number")) probe.languages = Array.from(langs as ArrayLike<string>);
    }
    if (watching) { probe.everVisible = everVisible; probe.interacted = interacted; }
  } catch {
    // a hostile or exotic environment: report what was read so far
  }
  return probe;
}

/** Signals to attach to an event: [] when nothing is odd or nothing can be read. Never throws. */
export function readClientSignals(): Signal[] {
  try {
    return clientSignals(readProbe());
  } catch {
    return [];
  }
}

/** Test hook: forget what was seen. */
export function resetPresenceForTests(): void {
  watching = false;
  interacted = false;
  everVisible = false;
}
