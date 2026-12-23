// Anonymous click counter: page paths, the allowlists (labels, hosts, routes, sitemap pages), body cleaning and caps, the
// Supabase calls against a stand-in client, the /api/ui handler in lib/ui-route.ts (opt-outs before anything is read, size cap,
// rate limit, our own accounts, logs carry no body; the route file itself pulls in next/navigation through the session code, so
// it is checked as source), the admin card's wording, the SQL file's grants and the privacy copy. No network.
// Run with: node --conditions=react-server --import tsx scripts/check-ui-clicks.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPrivatePath } from "../src/lib/analytics";
import { UI_HOSTS, UI_LABELS, UI_ROUTES } from "../src/lib/ui-labels";
import { MAX_N, OTHER, clickLabel, normLabel, pagePath } from "../src/lib/ui-target";
import { UiClicksError, cleanClicks, knownPage, recordClicks, safeTarget, schemaMissing, topClicks } from "../src/lib/ui-clicks";
import { createUiPost } from "../src/lib/ui-route";
import sitemapExport from "../src/app/sitemap";

// tsx loads src files as CommonJS under this .mts, so a default import can arrive as the whole module object.
const sitemap: typeof sitemapExport =
  typeof sitemapExport === "function" ? sitemapExport : (sitemapExport as unknown as { default: typeof sitemapExport }).default;

for (const k of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SITE_URL"]) delete process.env[k];

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const label = UI_LABELS.find((l) => /^[A-Z][a-z]+ [a-z]+$/.test(l)) ?? UI_LABELS[0];
const labels = UI_LABELS.filter((l) => normLabel(l) === l).slice(0, 80);

// ---------- page paths ----------
assert.equal(pagePath("/"), "/");
assert.equal(pagePath("/pricing"), "/pricing");
assert.equal(pagePath("/pricing/"), "/pricing", "a trailing slash is the same page");
assert.equal(pagePath("/guides/how-to-write-a-bio"), "/guides/how-to-write-a-bio");
assert.equal(pagePath("/Pricing"), null, "capitals are not our paths");
assert.equal(pagePath("/a/b/c/d"), null, "at most three segments");
assert.equal(pagePath("/p_Abc123"), null, "ids and odd characters are never stored");
assert.equal(pagePath("/pricing?ref=x"), null);
assert.equal(pagePath("pricing"), null);
assert.equal(pagePath("/" + "a".repeat(200)), null);
assert.equal(pagePath(42), null);

// ---------- public pages come from the sitemap ----------
const sitemapPaths = sitemap().map((e) => pagePath(new URL(e.url).pathname));
assert.ok(sitemapPaths.every((p) => p !== null), "every sitemap URL is a countable page");
assert.ok(sitemapPaths.every((p) => !isPrivatePath(p as string)), "the sitemap lists no signed-in page");
const guide = sitemapPaths.find((p) => p?.startsWith("/guides/"));
assert.ok(guide, "the sitemap has guide pages");
for (const p of ["/", "/pricing", "/privacy", "/demo", guide]) assert.equal(knownPage(p), p, `${p} is counted`);
for (const p of ["/admin", "/home", "/chats", "/onboarding", "/made-up-page", "/guides/not-a-real-guide"]) assert.equal(knownPage(p), null, `${p} is not counted`);

// ---------- targets ----------
assert.equal(safeTarget(`btn:${label}`), `btn:${label}`);
assert.equal(safeTarget(`toggle:${label}`), `toggle:${label}`);
assert.equal(safeTarget("btn:my secret plan for friday"), `btn:${OTHER}`, "words that are not ours are never stored");
assert.equal(safeTarget(`btn: ${label}`), `btn:${OTHER}`, "only normalised labels");
assert.equal(safeTarget("link:/pricing"), "link:/pricing");
assert.equal(safeTarget(`link:${guide}`), `link:${guide}`);
assert.ok(UI_ROUTES.includes("home"));
assert.equal(safeTarget("link:/home"), "link:/home", "a route of ours (the app) is a known link target");
assert.equal(safeTarget("link:/guides/someone-elses-slug"), `link:${OTHER}`);
assert.equal(safeTarget("link:/not-a-route-of-ours"), `link:${OTHER}`);
assert.equal(safeTarget("out:mail"), "out:mail");
assert.equal(safeTarget("out:tel"), "out:tel");
assert.ok(UI_HOSTS.includes("tinder.com"));
assert.equal(safeTarget("out:tinder.com"), "out:tinder.com");
assert.equal(safeTarget("out:evil.example"), `out:${OTHER}`);
assert.equal(safeTarget("dead:img"), "dead:img");
assert.equal(safeTarget("dead:video"), "dead:video");
assert.equal(safeTarget("dead:svg"), OTHER);
assert.equal(safeTarget("plain words"), OTHER);
assert.equal(safeTarget("form:Submit"), OTHER);
assert.equal(safeTarget(`btn:${"x".repeat(220)}`), OTHER);
assert.equal(safeTarget(null), OTHER);
assert.ok(!UI_LABELS.some((l) => l.includes("@") || l.includes("://")), "no address or URL in the label list");

// ---------- cleaning and caps ----------
assert.deepEqual(cleanClicks(null), []);
assert.deepEqual(cleanClicks({ items: "x" }), []);
assert.deepEqual(cleanClicks([{ kind: "click" }]), [], "the body is an object with items");
const one = { kind: "click", page: "/pricing", target: `btn:${label}`, n: 2 };
assert.deepEqual(cleanClicks({ items: [one] }), [{ kind: "click", page: "/pricing", target: `btn:${label}`, n: 2 }]);
assert.deepEqual(cleanClicks({ items: [{ ...one, kind: "hover" }, { ...one, page: "/home" }, { ...one, page: "/nope" }, { ...one, n: 0 }, { ...one, n: -3 }, { ...one, n: "x" }, 7, null] }), []);
assert.deepEqual(cleanClicks({ items: [{ ...one, n: 999 }] })[0].n, MAX_N, "one item adds at most MAX_N");
assert.deepEqual(cleanClicks({ items: [{ ...one, n: 15 }, { ...one, n: 15 }] }), [{ ...one, n: MAX_N }], "repeats merge and stay capped");
assert.deepEqual(cleanClicks({ items: [{ ...one, n: 1.9 }] })[0].n, 1, "whole clicks only");
const strangers = cleanClicks({ items: [{ ...one, target: "btn:first unknown words" }, { ...one, target: "btn:second unknown words" }] });
assert.deepEqual(strangers, [{ ...one, target: `btn:${OTHER}`, n: 4 }], "unknown labels share one (other) row");
const many = cleanClicks({ items: labels.map((l) => ({ kind: "click", page: "/", target: `btn:${l}`, n: 20 })) });
assert.ok(labels.length >= 61);
assert.equal(many.reduce((s, i) => s + i.n, 0), 200, "a request adds at most 200 clicks");
assert.ok(many.length <= 60, "at most 60 items are read");
const rage = cleanClicks({ items: [{ ...one, kind: "rage", n: 1 }] });
assert.equal(rage[0].kind, "rage");

// ---------- admin wording ----------
assert.equal(clickLabel(`btn:${label}`), `“${label}” button`);
assert.equal(clickLabel(`btn:${OTHER}`), "a button (words not on our list)");
assert.equal(clickLabel("link:/pricing"), "link to /pricing");
assert.equal(clickLabel("out:tinder.com"), "tinder.com (leaves the site)");
assert.equal(clickLabel("dead:img"), "picture (not a link)");

// ---------- Supabase calls (stand-in client) ----------
type Call = { fn: string; args: Record<string, unknown> };
function fakeClient(result: { data?: unknown; error?: { code?: string; message?: string } | null }) {
  const calls: Call[] = [];
  const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null }; } };
  return { client: client as unknown as SupabaseClient, calls };
}
{
  const { client, calls } = fakeClient({});
  await recordClicks(client, [], new Date("2026-12-23T23:59:59Z"));
  assert.equal(calls.length, 0, "nothing to store, no call");
  const items = cleanClicks({ items: [one] });
  await recordClicks(client, items, new Date("2026-12-23T23:59:59Z"));
  assert.deepEqual(calls, [{ fn: "record_ui_clicks", args: { p_day: "2026-12-23", p_items: items } }], "counts go to the UTC day");
}
{
  const { client } = fakeClient({ error: { code: "PGRST202", message: "no function" } });
  await assert.rejects(recordClicks(client, cleanClicks({ items: [one] })), (e: unknown) => e instanceof UiClicksError && e.code === "PGRST202" && schemaMissing(e.code));
}
{
  const data = [
    { page: "/", target: "dead:img", clicks: "2", rage: "0" },
    { page: "/pricing", target: `btn:${label}`, clicks: 9, rage: 1 },
    { page: "/demo", target: "link:/pricing", clicks: 9, rage: 3 }
  ];
  const { client, calls } = fakeClient({ data });
  const totals = await topClicks(client, 30, 25, new Date("2026-12-23T08:00:00Z"));
  assert.deepEqual(calls[0], { fn: "ui_click_totals", args: { p_from: "2026-11-24", p_to: "2026-12-23", p_limit: 25 } }, "30 days including today");
  assert.equal(totals.state, "ok");
  assert.deepEqual(totals.rows.map((r) => [r.page, r.clicks, r.rage]), [["/demo", 9, 3], ["/pricing", 9, 1], ["/", 2, 0]], "most clicked first, rage breaks ties");
}
{
  const { client } = fakeClient({ error: { code: "PGRST202" } });
  assert.deepEqual(await topClicks(client), { state: "setup", rows: [] }, "before the SQL file is applied the card says so");
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { logs.push(a); };
  try {
    const failing = fakeClient({ error: { code: "57014", message: "statement timeout on /pricing" } });
    assert.deepEqual(await topClicks(failing.client), { state: "error", rows: [] });
  } finally {
    console.error = original;
  }
  assert.deepEqual(logs, [["Admin query failed", "ui_clicks", "57014"]], "the code only, never the message");
}

// ---------- the route ----------
const routeSrc = read("../src/app/api/ui/route.ts");
assert.ok(!/export\s+(?:async\s+)?(?:const|function)\s+(?:GET|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(routeSrc), "POST only");
assert.ok(routeSrc.includes("export const POST = createUiPost("), "the route is the handler below");
assert.ok(routeSrc.includes("(await accountFromRequest(request))?.internal === true"), "the route asks for our own accounts");
assert.ok(routeSrc.includes("admin: getSupabaseAdmin"), "the route stores with the service-role client");
// Our own account: a header only this check sends. A lookup that throws stands for a broken session store.
const POST = createUiPost({
  internalAccount: async (request) => {
    if (request.headers.get("x-check-account") === "broken") throw new Error("session store down");
    return request.headers.get("x-check-account") === "ours";
  },
  admin: () => {
    throw new Error("no Supabase settings"); // what getSupabaseAdmin() does without its env
  }
});
const BROWSER = {
  "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  "accept-language": "en-US,en;q=0.9",
  origin: "https://www.noswipe.app",
  "content-type": "application/json"
};
const body = JSON.stringify({ items: [one] });
async function post(text: string, headers: Record<string, string> = {}) {
  const logs: unknown[][] = [];
  const [err, warn] = [console.error, console.warn];
  console.error = (...a: unknown[]) => { logs.push(a); };
  console.warn = (...a: unknown[]) => { logs.push(a); };
  try {
    const res = await POST(new Request("https://www.noswipe.app/api/ui", { method: "POST", body: text, headers: { ...BROWSER, ...headers } }));
    assert.equal(res.status, 204, "always 204");
    assert.equal(await res.text(), "");
  } finally {
    console.error = err;
    console.warn = warn;
  }
  return logs;
}
const stored = (logs: unknown[][]) => logs.some((l) => l[0] === "ui clicks not stored");
// Without Supabase settings every store attempt fails and logs; a request that logs nothing never reached the store.
const reached = await post(body, { "x-forwarded-for": "198.51.100.1" });
assert.deepEqual(reached, [["ui clicks not stored", "Error"]], "a clean request reaches the store; the log names the error only");
assert.ok(!JSON.stringify(reached).includes(label));
for (const [why, text, headers] of [
  ["Do Not Track", body, { dnt: "1" }],
  ["Global Privacy Control", body, { "sec-gpc": "1" }],
  ["a preview or another site", body, { origin: "https://noswipe-git-branch.vercel.app" }],
  ["a bot", body, { "user-agent": "curl/8.7.1" }],
  ["a declared oversize body", body, { "content-length": "20000" }],
  ["an oversize body without a length", JSON.stringify({ items: [one], pad: "x".repeat(20_000) }), {}],
  ["broken JSON", "{", {}],
  ["nothing countable", JSON.stringify({ items: [{ ...one, page: "/home" }] }), {}],
  ["our own account", body, { "x-check-account": "ours" }],
  ["an account lookup that fails", body, { "x-check-account": "broken" }]
] as const) {
  assert.equal(stored(await post(text, { "x-forwarded-for": "198.51.100.2", ...headers })), false, `${why}: nothing stored`);
}
let attempts = 0;
for (let i = 0; i < 61; i++) if (stored(await post(body, { "x-forwarded-for": "198.51.100.3" }))) attempts++;
assert.equal(attempts, 60, "60 batches an hour per address");
assert.ok(stored(await post(body, { "x-forwarded-for": "198.51.100.4" })), "other addresses are not limited");

const handlerSrc = read("../src/lib/ui-route.ts");
const at = (s: string) => { const i = handlerSrc.indexOf(s); assert.ok(i > 0, s); return i; };
assert.ok(at('h.get("dnt")') < at("readCapped(request, MAX_BODY)"), "opt-outs are checked before the body is read");
assert.ok(at("rateLimited(clientKey") < at("recordClicks(deps.admin()"));
assert.ok(at("deps.internalAccount(request)") < at("recordClicks(deps.admin()"), "our own accounts are never counted");

// ---------- tracker ----------
const tracker = read("../src/components/ui-track.tsx");
assert.ok(tracker.startsWith('"use client";'));
assert.ok(tracker.includes("!isInternalBrowser()"), "off in our own browser and on ?v= previews");
assert.ok(tracker.includes("isPrivatePath(p)"), "signed-in pages are never sent");
assert.ok(tracker.includes("doNotTrack") && tracker.includes("globalPrivacyControl") && tracker.includes("webdriver"));
assert.ok(!/fetch\(\s*["'`]https?:/.test(tracker) && !/sendBeacon\(\s*["'`]https?:/.test(tracker), "only our own /api/ui");
assert.ok(read("../src/app/layout.tsx").includes("<UiTrack />"));

// ---------- SQL file ----------
const sql = read("../supabase/2026-12-23-ui-clicks.sql");
assert.ok(sql.includes("alter table public.ui_counts enable row level security;"));
assert.ok(sql.includes("revoke all on public.ui_counts from public, anon, authenticated;"));
assert.ok(!/create policy/i.test(sql), "no policies: only the server key reads or writes");
assert.ok(!/grant[^;]*\bto\s+(anon|authenticated|public)\b/i.test(sql), "nothing granted to browsers");
assert.ok(!/security definer/i.test(sql));
assert.equal(sql.match(/security invoker\s+set search_path = ''/g)?.length, 2);
assert.ok(sql.includes("primary key (day, kind, page, target)"));
assert.ok(!/\b(ip|user_id|session|visitor|email)\b/i.test(sql.replace(/--.*$/gm, "")), "no column can hold a person");

// ---------- copy ----------
const privacy = read("../src/app/privacy/page.tsx");
assert.ok(privacy.includes("which of our own buttons and links get clicked"));
assert.ok(privacy.includes("Last updated December 23, 2026."));
assert.ok(read("../src/app/admin/traffic/clicks-section.tsx").includes("supabase/2026-12-23-ui-clicks.sql"));

console.log("check-ui-clicks: ok");
