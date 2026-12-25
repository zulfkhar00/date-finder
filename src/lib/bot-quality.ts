// Visit quality: is this session a person, a probable crawler, or a clear bot?
// Pure, no I/O, no "server-only": used by /api/event (per request), by the admin reports (per session)
// and by scripts/backfill-session-quality.ts (stored rows). One definition so all three agree.
//
// Two layers:
//  1. Request signals (classifyRequest): the User-Agent, Accept-Language, and the network the
//     request came from. Decided once, when the event arrives, and stored on funnel_events.quality.
//     "bot" is certain enough to also store device = 'bot' (which every report already drops).
//     "suspect" is a doubt, not a verdict: it stays in the table and an admin toggle brings it back.
//  2. Behaviour (sessionQualities): a direct visit that has exactly one page_view and nothing a person did
//     is "unengaged"; a visit that loads many pages in a few seconds and never does anything a person does
//     (no get_started, no form step) is a "page burst" crawler. Neither can be known at insert time, so
//     both are derived when the numbers are read.
//
// Privacy: the UA, IP and ASN are read and reduced to a label; none of them is stored or logged.

export const QUALITIES = ["human", "suspect", "bot"] as const;
export type Quality = (typeof QUALITIES)[number];

export const isQuality = (value: unknown): value is Quality => typeof value === "string" && (QUALITIES as readonly string[]).includes(value);

const RANK: Record<Quality, number> = { human: 0, suspect: 1, bot: 2 };
export const worstQuality = (a: Quality, b: Quality): Quality => (RANK[a] >= RANK[b] ? a : b);

// ---------- User-Agent ----------

// Headless / automation frameworks, uptime and SEO tools, link-preview and security scanners, HTTP libraries.
// `(?<!cu)bot` keeps the Cubot phone brand human. Real mobile Safari / Chrome / in-app browser UAs match none of this.
const AUTOMATION_UA = /headless|lighthouse|\bptst\b|puppeteer|playwright|phantomjs|selenium|webdriver|gtmetrix|pagespeed|chrome-lighthouse|prerender|inspectiontool|cypress|nightwatch|zombie\.js|browserless/i;
const CRAWLER_UA = /(?<!cu)bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|facebot|ahrefs|semrush|mj12|dataprovider|pingdom|uptime|monitor|preview|\bscan(ner|ning)?\b|httrack|scrapy|gptbot|chatgpt-user|oai-searchbot|claudebot|claude-user|claude-searchbot|anthropic-ai|perplexity|youbot|cohere-ai|ccbot|bytespider|amazonbot|applebot|petalbot|diffbot|imagesift|omgili|timpibot|meta-external|ia_archiver|archive\.org_bot|dotbot|rogerbot|screaming frog|sitebulb|seokicks|blexbot|serpstat|zoominfobot|barkrowler|netcraft|statuscake|site24x7|betterstack|better uptime|checkly|datadog|newrelic|gtmetrix|siteimprove|feedfetcher|feedly|embedly|skypeuripreview|telegrambot|twitterbot|linkedinbot|redditbot|quora link preview|vkshare|w3c_validator|validator\.nu/i;
const HTTP_CLIENT_UA = /python|curl\/|wget\/|libwww|httpclient|java\/|go-http|node-fetch|undici|axios|okhttp\/|\bgot\b\/|aiohttp|reqwest|\bhttpx\b|postmanruntime|insomnia\/|guzzle|libcurl|apache-httpclient|jersey\/|scrapy|mechanize|\bphp\/|ruby\b|perl\b|colly|\bhttp_request2|lwp::/i;

/** Why a User-Agent is a bot, or null when it looks like a browser. */
export function botUserAgentReason(userAgent: string | null | undefined): "automation" | "crawler" | "http_client" | null {
  const ua = (userAgent ?? "").trim();
  if (!ua) return null;
  if (AUTOMATION_UA.test(ua)) return "automation";
  if (CRAWLER_UA.test(ua)) return "crawler";
  if (HTTP_CLIENT_UA.test(ua)) return "http_client";
  return null;
}

export const isBotUserAgent = (userAgent: string | null | undefined) => botUserAgentReason(userAgent) !== null;

// ---------- Datacenter networks ----------

/**
 * Autonomous systems that are cloud / hosting providers: a person browsing from one of these is rare, a
 * script is common. Small on purpose; add an ASN here when a crawler shows up from one (and a test line).
 * Vercel does not document an AS-number header; `x-vercel-ip-as-number` / `cf-connecting-asn`-style values are
 * read when a proxy sends them, and the list does nothing when none arrives.
 */
export const CLOUD_ASNS: ReadonlyMap<number, string> = new Map([
  [37963, "Alibaba Cloud"], [45102, "Alibaba Cloud"],
  [45090, "Tencent Cloud"], [132203, "Tencent Cloud"],
  [55990, "Huawei Cloud"], [136907, "Huawei Cloud"],
  [55967, "Baidu Cloud"],
  [16509, "AWS"], [14618, "AWS"],
  [396982, "Google Cloud"], [15169, "Google"],
  [8075, "Microsoft Azure"],
  [14061, "DigitalOcean"],
  [16276, "OVH"],
  [24940, "Hetzner"],
  [63949, "Linode"], [20473, "Vultr"], [31898, "Oracle Cloud"]
]);

/** "AS16509", "16509" or " as 16509 " to 16509. null for anything else. */
export function parseAsn(raw: string | null | undefined): number | null {
  const m = /^\s*(?:as)?\s*(\d{1,10})\s*$/i.exec(raw ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function cloudProviderFromHeaders(headers: { get(name: string): string | null }): string | null {
  const asn = parseAsn(headers.get("x-vercel-ip-as-number") ?? headers.get("x-asn") ?? headers.get("cf-connecting-asn"));
  return asn === null ? null : (CLOUD_ASNS.get(asn) ?? null);
}

// ---------- Request ----------

export type RequestQuality = { quality: Quality; reasons: string[] };

/** Vercel's traffic-source classification (Priority projects only): tor / vpn / proxy / res-proxy / abuse. A plain VPN is not suspicious. */
function wafSourceSuspect(headers: { get(name: string): string | null }): boolean {
  const raw = headers.get("x-vercel-waf-source");
  return !!raw && raw.split(",").some((v) => ["tor", "proxy", "res-proxy", "abuse"].includes(v.trim().toLowerCase()));
}

/** What the request itself says. `reasons` are short machine labels for the admin and the backfill report. */
export function classifyRequest(headers: { get(name: string): string | null }): RequestQuality {
  const reasons: string[] = [];
  const ua = (headers.get("user-agent") ?? "").trim();
  const uaReason = botUserAgentReason(ua);
  if (!ua) reasons.push("no_user_agent");
  if (uaReason) reasons.push(`ua_${uaReason}`);

  const noLanguage = !(headers.get("accept-language") ?? "").trim();
  if (noLanguage) reasons.push("no_accept_language");
  const cloud = cloudProviderFromHeaders(headers);
  if (cloud) reasons.push("datacenter_asn");
  if (wafSourceSuspect(headers)) reasons.push("anonymizing_network");

  // Clear bots: the UA says so, there is no UA at all, or a hosting network that also hides its language.
  if (uaReason || !ua || (cloud && noLanguage)) return { quality: "bot", reasons };
  if (noLanguage || cloud || reasons.includes("anonymizing_network")) return { quality: "suspect", reasons };
  return { quality: "human", reasons };
}

// ---------- Signals: a bot needs two that agree ----------

/**
 * One cheap observation about a visit. A single signal never flags anyone; a session is a bot only when
 * signals from two different families agree and at least one of them is strong. Families, so two readings of
 * the same fact do not count twice:
 *   automation  webdriver, headless_hint           (the browser says it is driven by a script)  STRONG
 *   locale      no_languages                       (no language at all: the browser, or the request header)  STRONG
 *   behaviour   passive_onboarding                 (opened onboarding, never clicked or typed anything)  STRONG
 *   presence    never_visible, no_interaction      (the page was never shown / touched)  weak
 *   origin      desktop_direct, datacenter         (no source on a desktop, hosting network)  weak
 *   timing      instant_open                       (onboarding opened seconds after the first page)  weak
 * Weak signals alone never flag: a fast real desktop user is direct + instant + untouched and stays human, and
 * mobile Safari without pointer events only ever trips "no_interaction".
 */
export const CLIENT_SIGNALS = ["webdriver", "headless_hint", "no_languages", "never_visible", "no_interaction"] as const;
export const DERIVED_SIGNALS = ["passive_onboarding", "desktop_direct", "instant_open", "datacenter"] as const;
export type Signal = (typeof CLIENT_SIGNALS)[number] | (typeof DERIVED_SIGNALS)[number];

const SIGNAL_FAMILY: Record<Signal, { family: string; strong: boolean }> = {
  webdriver: { family: "automation", strong: true },
  headless_hint: { family: "automation", strong: true },
  no_languages: { family: "locale", strong: true },
  passive_onboarding: { family: "behaviour", strong: true },
  never_visible: { family: "presence", strong: false },
  no_interaction: { family: "presence", strong: false },
  desktop_direct: { family: "origin", strong: false },
  datacenter: { family: "origin", strong: false },
  instant_open: { family: "timing", strong: false }
};

export const isSignal = (value: unknown): value is Signal => typeof value === "string" && Object.hasOwn(SIGNAL_FAMILY, value);

/** What the browser may report about itself: the known client signals only, once each, at most five. Anything else is dropped. */
export function cleanClientSignals(raw: unknown): Signal[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<Signal>();
  for (const v of raw.slice(0, 16)) if (typeof v === "string" && (CLIENT_SIGNALS as readonly string[]).includes(v)) out.add(v as Signal);
  return [...out];
}

/** The verdict on a set of signals. `flagged` only when two families agree and one of them is strong. */
export function judgeSignals(signals: Iterable<string>): { flagged: boolean; signals: Signal[] } {
  const known = [...new Set([...signals].filter(isSignal))];
  const families = new Set(known.map((s) => SIGNAL_FAMILY[s].family));
  const strong = known.some((s) => SIGNAL_FAMILY[s].strong);
  return { flagged: families.size >= 2 && strong, signals: known };
}

export type ClientProbe = {
  webdriver?: boolean | null;
  /** navigator.languages; undefined when the browser has no such property (an old one), which is not a signal. */
  languages?: readonly string[] | null;
  userAgent?: string | null;
  /** The page was visible at some point before the event. */
  everVisible?: boolean | null;
  /** A pointer, touch, scroll or key event happened before the event. */
  interacted?: boolean | null;
};

const HEADLESS_HINT = /headless|phantomjs|puppeteer|playwright/i;

/** Signals from what the browser reports. Pure; the browser side only gathers the probe. */
export function clientSignals(probe: ClientProbe): Signal[] {
  const out: Signal[] = [];
  if (probe.webdriver === true) out.push("webdriver");
  if (probe.userAgent && HEADLESS_HINT.test(probe.userAgent)) out.push("headless_hint");
  if (Array.isArray(probe.languages) && probe.languages.length === 0) out.push("no_languages");
  if (probe.everVisible === false) out.push("never_visible");
  if (probe.interacted === false) out.push("no_interaction");
  return out;
}

/** Request reasons (classifyRequest) that are signals too. A missing Accept-Language and an empty navigator.languages are one fact: same signal. */
export function requestSignals(reasons: readonly string[]): Signal[] {
  const out: Signal[] = [];
  if (reasons.includes("no_accept_language")) out.push("no_languages");
  if (reasons.includes("datacenter_asn")) out.push("datacenter");
  return out;
}

/**
 * The stored label after the browser's signals are added to the request's: unchanged unless two signal families
 * agree, in which case a bot. Never lowers a label.
 */
export function escalateWithClientSignals(current: Quality, requestReasons: readonly string[], client: readonly Signal[]): Quality {
  if (current === "bot" || client.length === 0) return current;
  return judgeSignals([...requestSignals(requestReasons), ...client]).flagged ? "bot" : current;
}

// ---------- Session ----------

/**
 * The country notice fires by itself on page load for visitors outside PAID_COUNTRIES, so it says nothing about
 * whether anyone is there: a single page_view is "unengaged" with or without it.
 */
const COUNTRY_NOTICE_EVENT = "checkout_blocked_country";
/** A visit this young may still be about to do something: never called unengaged yet. */
export const UNENGAGED_GRACE_MS = 30 * 60_000;

/**
 * A JS-executing scanner (seen 22-24 Nov: desktop browsers from EU datacenters, landing on /login or a landing
 * page, no referrer, no Accept-Language oddity) walks the site: 6+ page_views inside this window and nothing but
 * the passive events below. A person cannot read that many pages that fast, and never skips get_started.
 */
export const BURST_PAGE_VIEWS = 6;
export const BURST_WINDOW_MS = 90_000;
/** Onboarding opened this soon after the first page of the visit counts as the "instant open" timing signal (weak, never alone). */
export const INSTANT_OPEN_MS = 25_000;
/** Events a page load fires by itself (reserve_start on /onboarding, the country notice). Anything else is a person acting. */
const PASSIVE_EVENTS = new Set(["page_view", "reserve_start", COUNTRY_NOTICE_EVENT]);

export type QualityEvent = {
  created_at: string;
  event: string;
  session_id: string | null;
  device?: string | null;
  quality?: string | null;
  utm_source?: string | null;
  referrer_host?: string | null;
  in_app_source?: string | null;
  landing_path?: string | null;
  country?: string | null;
};

export type SessionQuality = { quality: Quality; reasons: string[]; firstAt: number };

const REACHED_PAID = new Set(["paid"]);

/**
 * Quality of every session in `events`. Worst stored label wins; device 'bot' counts as bot; then the
 * behavioural rule. Rows from before the quality column (quality null) are "legacy": treated as human unless
 * the device says bot or the behaviour does. A session that PAID is never downgraded to
 * suspect (money is never hidden by a doubt); only a certain bot is dropped. An unpaid checkout from a suspect session is filtered.
 */
export function sessionQualities(events: readonly QualityEvent[], nowMs: number): Map<string, SessionQuality> {
  type Acc = { first: number; last: number; n: number; notices: number; pageViews: number; active: boolean; checkout: boolean; captured: boolean; sourced: boolean; stored: Quality; deviceBot: boolean; storedBot: boolean; firstView: number | null; started: number | null; desktop: boolean };
  const acc = new Map<string, Acc>();
  for (const e of events) {
    if (!e.session_id) continue;
    const at = Date.parse(e.created_at);
    if (Number.isNaN(at)) continue;
    let a = acc.get(e.session_id);
    if (!a) { a = { first: at, last: at, n: 0, notices: 0, pageViews: 0, active: false, checkout: false, captured: false, sourced: false, stored: "human", deviceBot: false, storedBot: false, firstView: null, started: null, desktop: false }; acc.set(e.session_id, a); }
    a.first = Math.min(a.first, at);
    a.last = Math.max(a.last, at);
    a.n += 1;
    if (e.event === COUNTRY_NOTICE_EVENT) a.notices += 1;
    if (e.event === "page_view") { a.pageViews += 1; a.firstView = a.firstView === null ? at : Math.min(a.firstView, at); }
    if (e.event === "reserve_start") a.started = a.started === null ? at : Math.min(a.started, at);
    if (e.device === "desktop") a.desktop = true;
    if (!PASSIVE_EVENTS.has(e.event)) a.active = true;
    if (REACHED_PAID.has(e.event)) a.checkout = true;
    if (e.device || e.in_app_source || e.utm_source || e.referrer_host || e.landing_path || e.country) a.captured = true;
    if (e.in_app_source || e.utm_source || e.referrer_host) a.sourced = true;
    if (e.device === "bot") a.deviceBot = true;
    if (isQuality(e.quality)) {
      a.stored = worstQuality(a.stored, e.quality);
      if (e.quality === "bot") a.storedBot = true;
    }
  }
  const out = new Map<string, SessionQuality>();
  for (const [id, a] of acc) {
    const reasons: string[] = [];
    let quality: Quality = "human";
    if (a.deviceBot || a.storedBot) { quality = "bot"; reasons.push(a.deviceBot ? "device_bot" : "stored_bot"); }
    else if (a.stored === "suspect") { quality = "suspect"; reasons.push("stored_suspect"); }
    if (quality !== "bot" && !a.active && !a.checkout && a.pageViews >= BURST_PAGE_VIEWS && a.last - a.first <= BURST_WINDOW_MS) {
      quality = "bot";
      reasons.push("page_burst");
    }
    if (quality !== "bot" && a.captured && !a.sourced && a.pageViews === 1 && a.n - a.notices === 1 && nowMs - a.last > UNENGAGED_GRACE_MS) {
      quality = worstQuality(quality, "suspect");
      reasons.push("unengaged_direct");
    }
    // Onboarding opened with no human action in the whole visit (no Get started click, no form step), judged only
    // once the visit is old enough that nothing more is coming. Needs a second signal family (see judgeSignals).
    // Only for visits recorded with traffic fields: before 3 Nov get_started was not recorded, so an old visit that
    // opened onboarding looks passive whatever the person did.
    if (quality !== "bot" && a.started !== null && a.captured && !a.active && !a.checkout && nowMs - a.last > UNENGAGED_GRACE_MS) {
      const found: Signal[] = ["passive_onboarding"];
      if (a.desktop && a.captured && !a.sourced) found.push("desktop_direct");
      if (a.firstView !== null && a.started - a.firstView <= INSTANT_OPEN_MS) found.push("instant_open");
      const verdict = judgeSignals(found);
      if (verdict.flagged) { quality = "bot"; reasons.push("automated_onboarding"); }
    }
    if (quality === "suspect" && a.checkout) { quality = "human"; reasons.push("paid"); }
    out.set(id, { quality, reasons, firstAt: a.first });
  }
  return out;
}

export type QualityFilter = { includeSuspect: boolean };

/** Whether a session with this quality is counted. Bots never are. */
export const counts = (q: Quality | undefined, filter: QualityFilter): boolean => q === undefined || q === "human" || (q === "suspect" && filter.includeSuspect);

export type FilteredSessions = { bot: number; suspect: number; reasons: Record<string, number> };

/** How many sessions were left out and why (for the admin note). `inRange` limits it to a window. */
export function summariseFiltered(qualities: ReadonlyMap<string, SessionQuality>, filter: QualityFilter, inRange: (firstAt: number) => boolean = () => true): FilteredSessions {
  const out: FilteredSessions = { bot: 0, suspect: 0, reasons: {} };
  for (const q of qualities.values()) {
    if (q.quality === "human" || !inRange(q.firstAt)) continue;
    if (q.quality === "suspect" && filter.includeSuspect) continue;
    out[q.quality] += 1;
    for (const r of q.reasons) out.reasons[r] = (out.reasons[r] ?? 0) + 1;
  }
  return out;
}

const REASON_LABELS: Record<string, string> = {
  device_bot: "crawler or automation user agent",
  stored_bot: "crawler or automation user agent",
  stored_suspect: "no browser language or a datacenter / anonymizing network",
  unengaged_direct: "one page view, no source, no interaction",
  page_burst: "many pages in seconds, no interaction",
  automated_onboarding: "opened onboarding with no click or typing, no source or opened within seconds"
};

/** "3 likely bots (crawler or automation user agent: 3), 5 suspect sessions (...)": the sentence the admin shows. null when nothing was filtered. */
export function describeFiltered(f: FilteredSessions): string | null {
  if (f.bot + f.suspect === 0) return null;
  const parts: string[] = [];
  const counts = new Map<string, number>();
  for (const [reason, n] of Object.entries(f.reasons)) {
    if (reason === "paid") continue;
    const label = REASON_LABELS[reason] ?? reason;
    counts.set(label, (counts.get(label) ?? 0) + n);
  }
  const why = [...counts].sort((a, b) => b[1] - a[1]).map(([label, n]) => `${label}: ${n}`).join("; ");
  if (f.bot) parts.push(`${f.bot} bot ${f.bot === 1 ? "session" : "sessions"}`);
  if (f.suspect) parts.push(`${f.suspect} suspect ${f.suspect === 1 ? "session" : "sessions"}`);
  return `${parts.join(" and ")} left out${why ? ` (${why})` : ""}.`;
}

// ---------- Backfill ----------

export type BackfillPlan = {
  sessions: number;
  byQuality: Record<Quality, number>;
  reasons: Record<string, number>;
  /** Sessions to write: only those that are not human, and whose stored label is missing or lower. Human rows stay NULL (legacy). */
  updates: { sessionId: string; quality: "suspect" | "bot" }[];
  /** Page-view sessions counted before (device bot dropped, nothing else) and after (humans only). */
  pageViewSessions: { before: number; after: number };
  /** Non-human sessions per country (2-letter or "unknown"), for the report. */
  countries: Record<string, { suspect: number; bot: number }>;
  /** Per UTC window (7 and 14 days): sessions before the backfill (stored bot flags only) and after (this plan applied). */
  windows: Record<number, WindowCounts>;
};

/** Sessions by label; `opened` = the ones that reached onboarding (reserve_start). */
export type LabelCounts = { bot: number; suspect: number; real: number; opened: { bot: number; suspect: number; real: number } };
export type WindowCounts = { before: LabelCounts; after: LabelCounts };

/** First millisecond of the UTC window of `days` calendar days ending now (today included). Same on any machine time zone. */
export function utcWindowStart(days: number, nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - (days - 1) * 24 * 60 * 60 * 1000;
}

export const REPORT_WINDOWS = [7, 14] as const;

/** Reclassifies stored events (country, device, referrer, event counts per session, stored quality). Pure: the script does the I/O. */
export function planBackfill(events: readonly QualityEvent[], nowMs: number): BackfillPlan {
  const qualities = sessionQualities(events, nowMs);
  const storedBy = new Map<string, Quality>();
  const country = new Map<string, string>();
  const pageView = new Set<string>();
  const deviceBot = new Set<string>();
  for (const e of events) {
    if (!e.session_id) continue;
    if (isQuality(e.quality)) storedBy.set(e.session_id, worstQuality(storedBy.get(e.session_id) ?? "human", e.quality));
    if (e.country && !country.has(e.session_id)) country.set(e.session_id, e.country);
    if (e.event === "page_view") pageView.add(e.session_id);
    if (e.device === "bot") deviceBot.add(e.session_id);
  }
  const opened = new Set<string>();
  for (const e of events) if (e.session_id && e.event === "reserve_start") opened.add(e.session_id);
  const empty = (): LabelCounts => ({ bot: 0, suspect: 0, real: 0, opened: { bot: 0, suspect: 0, real: 0 } });
  const windows: Record<number, WindowCounts> = Object.fromEntries(REPORT_WINDOWS.map((d) => [d, { before: empty(), after: empty() }]));
  const labelOf = (q: Quality): "bot" | "suspect" | "real" => (q === "human" ? "real" : q);
  for (const [id, q] of qualities) {
    // Before = what is stored today (device bot, or the quality column); after = the plan applied. Rows with no label count as real.
    const was: Quality = deviceBot.has(id) ? "bot" : (storedBy.get(id) ?? "human");
    for (const d of REPORT_WINDOWS) {
      if (q.firstAt < utcWindowStart(d, nowMs)) continue;
      for (const [counts, label] of [[windows[d].before, labelOf(was)], [windows[d].after, labelOf(q.quality)]] as const) {
        counts[label] += 1;
        if (opened.has(id)) counts.opened[label] += 1;
      }
    }
  }
  const plan: BackfillPlan = { sessions: qualities.size, byQuality: { human: 0, suspect: 0, bot: 0 }, reasons: {}, updates: [], pageViewSessions: { before: 0, after: 0 }, countries: {}, windows };
  for (const [id, q] of qualities) {
    plan.byQuality[q.quality] += 1;
    if (pageView.has(id)) {
      if (!deviceBot.has(id)) plan.pageViewSessions.before += 1;
      if (q.quality === "human") plan.pageViewSessions.after += 1;
    }
    if (q.quality === "human") continue;
    for (const r of q.reasons) plan.reasons[r] = (plan.reasons[r] ?? 0) + 1;
    const c = country.get(id) ?? "unknown";
    (plan.countries[c] ??= { suspect: 0, bot: 0 })[q.quality] += 1;
    if (RANK[storedBy.get(id) ?? "human"] < RANK[q.quality]) plan.updates.push({ sessionId: id, quality: q.quality });
  }
  return plan;
}
