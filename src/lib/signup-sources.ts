// Pure: profiles (one per signed-up account) grouped by first-touch source and landing page.
// Internal / test accounts are dropped. No I/O so scripts can import it directly.

import { NOT_CAPTURED_CHANNEL, isAiAssistantChannel } from "@/lib/traffic";

export type SignupProfile = { created_at: string; internal: boolean | null; first_touch_source: string | null; first_touch_landing: string | null };
export type SignupRow = { key: string; signups: number };
export type SignupSources = { total: number; ai: number; bySource: SignupRow[]; byLanding: SignupRow[] };

function tally(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function rows(map: Map<string, number>): SignupRow[] {
  return [...map].map(([key, signups]) => ({ key, signups })).sort((a, b) => b.signups - a.signups || a.key.localeCompare(b.key));
}

/** Signups with created_at in [fromMs, toMs). */
export function signupsByFirstTouch(profiles: readonly SignupProfile[], fromMs: number, toMs: number): SignupSources {
  const source = new Map<string, number>();
  const landing = new Map<string, number>();
  let total = 0;
  let ai = 0;
  for (const p of profiles) {
    const at = Date.parse(p.created_at);
    if (p.internal || !(at >= fromMs && at < toMs)) continue;
    total += 1;
    const s = p.first_touch_source || NOT_CAPTURED_CHANNEL;
    tally(source, s);
    tally(landing, p.first_touch_landing || NOT_CAPTURED_CHANNEL);
    if (isAiAssistantChannel(s)) ai += 1;
  }
  return { total, ai, bySource: rows(source), byLanding: rows(landing) };
}
