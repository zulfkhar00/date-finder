import { PROBE_SESSION_PREFIX } from "@/lib/internal-traffic";
import { attributionSchema, cleanVariant, DEFAULT_VARIANT, UTM_KEYS, type Attribution, type ClientEventName } from "@/lib/attribution";
import { heroLabel, HERO_COOKIE } from "@/lib/hero-experiment";
import { readClientSignals, watchPresence } from "@/lib/client-signals";

// Browser-only helpers. First-touch attribution lives in a first-party cookie (30 days) so a
// visitor who comes back later still counts toward the campaign that brought them. The funnel
// session id lives in sessionStorage (one per tab session). No third-party scripts.

const COOKIE = "ns_attr";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
const SESSION_KEY = "ns_sid";
const ONCE_PREFIX = "ns_once_";

function readCookie(): Attribution | null {
  const raw = document.cookie.split("; ").find((part) => part.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  try {
    const parsed = attributionSchema.safeParse(JSON.parse(decodeURIComponent(raw.slice(COOKIE.length + 1))));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeCookie(value: Attribution) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Max-Age=${COOKIE_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
}

function externalReferrer(): string | undefined {
  if (!document.referrer) return undefined;
  try {
    return new URL(document.referrer).origin === window.location.origin ? undefined : document.referrer;
  } catch {
    return undefined;
  }
}

/** ?v=a / ?v=b is the hero QA preview, not a campaign variant. */
function campaignV(value: string | null): string | undefined {
  return value && value !== "a" && value !== "b" ? value : undefined;
}

/** Home hero A/B bucket from the server-set ns_hero cookie, as the variant label (hero-a / hero-b), or null. */
function heroVariantLabel(): string | null {
  const raw = document.cookie.split("; ").find((part) => part.startsWith(`${HERO_COOKIE}=`));
  return raw ? heroLabel(raw.slice(HERO_COOKIE.length + 1)) : null;
}

/**
 * The hero bucket tags every event and the reservation, unless the visit already carries an explicit campaign variant
 * (?variant=...), which keeps its own label. Applied on read, so the first-touch cookie is not rewritten.
 */
function withHeroVariant(value: Attribution): Attribution {
  const hero = heroVariantLabel();
  return hero && value.variant === DEFAULT_VARIANT ? { ...value, variant: hero } : value;
}

/** Reads UTM/variant/referrer on the first landing and keeps them; later calls return the stored value. */
export function captureAttribution(): Attribution {
  return withHeroVariant(captureFirstTouch());
}

function captureFirstTouch(): Attribution {
  const stored = readCookie();
  if (stored) return stored;
  const params = new URLSearchParams(window.location.search);
  const raw: Record<string, unknown> = { variant: params.get("variant") ?? campaignV(params.get("v")), referrer: externalReferrer(), ref: params.get("ref") ?? undefined };
  for (const key of UTM_KEYS) raw[key] = params.get(key) ?? undefined;
  const parsed = attributionSchema.safeParse(raw);
  const value: Attribution = parsed.success ? parsed.data : { variant: cleanVariant(undefined), utm_source: undefined, utm_medium: undefined, utm_campaign: undefined, utm_content: undefined, utm_term: undefined, referrer: undefined, ref: undefined };
  try { writeCookie(value); } catch { /* cookies disabled */ }
  return value;
}

/**
 * Attributes an internal campaign link without overwriting a real first-touch campaign.
 * This lets an untagged search visitor who lands on a guide be credited to that guide
 * before the CTA click event is recorded.
 */
export function captureInternalLinkAttribution(href: string): Attribution {
  const stored = readCookie();
  if (stored && (stored.utm_source || stored.utm_medium || stored.utm_campaign)) return withHeroVariant(stored);

  try {
    const url = new URL(href, window.location.origin);
    const raw: Record<string, unknown> = {
      variant: stored?.variant ?? url.searchParams.get("variant") ?? campaignV(url.searchParams.get("v")),
      referrer: stored?.referrer ?? externalReferrer(),
      ref: stored?.ref ?? url.searchParams.get("ref") ?? undefined
    };
    for (const key of UTM_KEYS) raw[key] = url.searchParams.get(key) ?? stored?.[key];
    const parsed = attributionSchema.safeParse(raw);
    if (!parsed.success) return stored ? withHeroVariant(stored) : captureAttribution();
    try { writeCookie(parsed.data); } catch { /* cookies disabled */ }
    return withHeroVariant(parsed.data);
  } catch {
    return stored ? withHeroVariant(stored) : captureAttribution();
  }
}

export function getFunnelSessionId(): string {
  // Founder/test browsers get a probe-prefixed id: their events are recorded (so we can prove the
  // funnel works end to end) but the real-funnel numbers drop every probe session.
  const internal = isInternalBrowser();
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing && existing.startsWith(PROBE_SESSION_PREFIX) === internal) return existing;
    const created = internal ? probeSessionId() : crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return internal ? probeSessionId() : crypto.randomUUID();
  }
}

/** Continues, in this tab, a visit that asked for its sign-in code in another tab of this browser, so it is counted once. */
export function adoptFunnelSessionId(id: string) {
  try {
    // A founder or QA preview visit stays a probe in the new tab too.
    if (id.startsWith(PROBE_SESSION_PREFIX) && !isInternalBrowser()) window.sessionStorage.setItem(QA_KEY, "1");
    window.sessionStorage.setItem(SESSION_KEY, id);
    window.sessionStorage.setItem(ONCE_PREFIX + "reserve_start", "1"); // the first tab already sent it
  } catch { /* storage unavailable */ }
}

/**
 * Returns true the first time it is called for `key` in this tab session. When storage is unavailable it returns
 * false: with no storage there is no stable session id either, so a once-per-session event is simply not sent
 * (better no event than one per call under a throwaway id).
 */
function firstTimeThisSession(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(ONCE_PREFIX + key)) return false;
    window.sessionStorage.setItem(ONCE_PREFIX + key, "1");
    return true;
  } catch {
    return false;
  }
}

const INTERNAL_KEY = "ns_internal";
const QA_KEY = "ns_qa";

/**
 * Founder flag: open any page with ?internal=1 once on a device and that browser is marked
 * internal; ?internal=0 turns it back on as a normal visitor. Internal browsers still send funnel
 * events, under a probe session id (see getFunnelSessionId), so they never count as real users.
 */
export function isInternalBrowser(): boolean {
  try {
    // QA preview of the home hero test (?v=a or ?v=b): this tab session is a probe, so it is never counted.
    const preview = new URLSearchParams(window.location.search).get("v");
    if (preview === "a" || preview === "b") window.sessionStorage.setItem(QA_KEY, "1");
    if (window.sessionStorage.getItem(QA_KEY) === "1") return true;
  } catch { /* storage blocked */ }
  try {
    const flag = new URLSearchParams(window.location.search).get("internal");
    if (flag === "1") window.localStorage.setItem(INTERNAL_KEY, "1");
    if (flag === "0") window.localStorage.removeItem(INTERNAL_KEY);
    return window.localStorage.getItem(INTERNAL_KEY) === "1";
  } catch {
    return false;
  }
}

export type TrackOptions = {
  oncePerSession?: boolean;
  /** Stripe Checkout Session id: required for the checkout_* / payment_* events. */
  checkoutId?: string;
  /** Whitelisted checkout detail; the server re-validates and drops anything else. */
  detail?: { code?: string; type?: string; paymentMethod?: string; reason?: string; seconds?: number; flow?: string; fields?: string };
  /** Extra part of the once-per-session key (e.g. the reason of a refused code), so each reason records once. */
  onceKey?: string;
  /** Prefer navigator.sendBeacon (survives the page going away); falls back to fetch keepalive. */
  beacon?: boolean;
};

/**
 * Sends a body to /api/event. sendBeacon first when asked (it is the only transport that reliably
 * survives pagehide on mobile Safari), then fetch with keepalive when sendBeacon is missing, refuses
 * the payload, or throws (some ad blockers make it return false). Never throws.
 */
export function postFunnelEvent(body: string, preferBeacon: boolean) {
  try {
    if (preferBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      if (navigator.sendBeacon("/api/event", new Blob([body], { type: "application/json" }))) return;
    }
  } catch {
    // fall through to fetch
  }
  try {
    void fetch("/api/event", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  } catch {
    // blocked outright: nothing more to try
  }
}

export function trackEvent(event: ClientEventName, options: TrackOptions = {}) {
  try {
    // Once-per-tab-session key: checkout events are once per Checkout Session (payment_error per code).
    watchPresence();
    const onceKey = [event, options.checkoutId, options.detail?.code, options.onceKey].filter(Boolean).join(":");
    if (options.oncePerSession && !firstTimeThisSession(onceKey)) return;
    const attribution = captureAttribution();
    // Source hints ride on every event (first-touch cookie values); where the visit came from and
    // which page it landed on are only meaningful once, on page_view. The server reduces them.
    const landing = event === "page_view" ? { referrer: externalReferrer(), landingPath: window.location.pathname } : {};
    // Bot signals ride on the two events a visit always starts with; the server decides what they add up to.
    const signals = event === "page_view" || event === "reserve_start" ? readClientSignals() : [];
    const body = JSON.stringify({
      sessionId: getFunnelSessionId(),
      event,
      variant: attribution.variant,
      utmCampaign: attribution.utm_campaign,
      ref: attribution.ref,
      utmSource: attribution.utm_source,
      utmMedium: attribution.utm_medium,
      utmContent: attribution.utm_content,
      ...(options.checkoutId ? { checkoutId: options.checkoutId, detail: options.detail } : {}),
      // The one non-checkout detail: the reason token of a refused code (the server keeps nothing else).
      ...(!options.checkoutId && event === "ob_code_error" && options.detail?.reason ? { detail: { reason: options.detail.reason } } : {}),
      // And the flow tokens of the first answers (which flow, which screen). The server keeps only known tokens.
      ...(!options.checkoutId && event === "ob_basics_done" && options.detail?.flow ? { detail: { flow: options.detail.flow, fields: options.detail.fields } } : {}),
      ...(signals.length ? { signals } : {}),
      ...landing
    });
    postFunnelEvent(body, options.beacon === true);
  } catch {
    // Tracking must never affect the page.
  }
}

/** A valid UUID that starts with the probe prefix (the /api/event schema requires z.uuid()). */
function probeSessionId(): string {
  return PROBE_SESSION_PREFIX + crypto.randomUUID().slice(PROBE_SESSION_PREFIX.length);
}
