import "server-only";
import { NextResponse } from "next/server";
import { classifyRequest } from "@/lib/bot-quality";
import { isNonProductionOrigin } from "@/lib/internal-traffic";
import { cleanClicks, recordClicks, schemaMissing, UiClicksError } from "@/lib/ui-clicks";

const MAX_BODY = 16_384;
const WINDOW_MS = 3_600_000;
const MAX_PER_WINDOW = 60;
const MAX_TRACKED_CLIENTS = 5_000;

export type UiPostDeps = {
  /** True for our own signed-in accounts. Asked only for a countable batch that passed every other check. */
  internalAccount: (request: Request) => Promise<boolean>;
  /** The service-role client, made only when a batch is stored. */
  admin: () => Parameters<typeof recordClicks>[0];
};

const done = () => new NextResponse(null, { status: 204 });

function clientKey(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/** Reads at most `max` bytes and gives up on anything longer, so a body without a content-length can't fill memory. */
async function readCapped(request: Request, max: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      return "";
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** POST /api/ui (app/api/ui/route.ts): anonymous click counts from public pages (components/ui-track.tsx). Always 204: the page
 *  never waits on it or learns anything from it. Same opt-outs as the page-view beacon: Do Not Track, Global Privacy Control,
 *  previews and localhost, bots, our own accounts. Safe before supabase/2026-12-23-ui-clicks.sql is applied: nothing is stored and
 *  one warning is logged per server instance. One handler per server instance: the rate limit and that warning live in it. */
export function createUiPost(deps: UiPostDeps): (request: Request) => Promise<Response> {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let missingLogged = false;

  function rateLimited(key: string, now: number): boolean {
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (hits.size >= MAX_TRACKED_CLIENTS) {
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
        if (hits.size >= MAX_TRACKED_CLIENTS) hits.clear();
      }
      hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return false;
    }
    entry.count += 1;
    return entry.count > MAX_PER_WINDOW;
  }

  return async function POST(request: Request) {
    const h = request.headers;
    if (h.get("dnt") === "1" || h.get("sec-gpc") === "1") return done();
    if (isNonProductionOrigin(h.get("origin"), process.env.SITE_URL ? new URL(process.env.SITE_URL).hostname : undefined)) return done();
    if (classifyRequest(h).quality === "bot") return done();
    if (Number(h.get("content-length") ?? 0) > MAX_BODY) return done();
    const text = await readCapped(request, MAX_BODY).catch(() => "");
    if (!text) return done();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return done();
    }
    const items = cleanClicks(body);
    if (items.length === 0) return done();
    if (rateLimited(clientKey(request), Date.now())) return done();
    // A lookup that fails can't tell us from a visitor, so that batch is not counted.
    if (await deps.internalAccount(request).catch(() => true)) return done();
    try {
      await recordClicks(deps.admin(), items);
    } catch (e) {
      if (e instanceof UiClicksError && schemaMissing(e.code)) {
        if (!missingLogged) console.warn("ui clicks: table not set up yet, apply supabase/2026-12-23-ui-clicks.sql");
        missingLogged = true;
      } else {
        // The code or the error's name only: never the body.
        console.error("ui clicks not stored", e instanceof UiClicksError ? (e.code ?? "unknown") : e instanceof Error ? e.name : "unknown");
      }
    }
    return done();
  };
}
