// Rules for carrying a guest's first answers into the tab opened by the emailed sign-in link. Synthetic data, no browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HANDOFF_KEY, HANDOFF_TTL_MS, dropHandoff, readHandoff, receiveHandoff, refreshHandoff, saveHandoff } from "../src/lib/app/link-handoff";
import { GUEST_KEY, PENDING_CODE_KEY, parseGuestSaved, pendingCodeValue } from "../src/lib/app/onboarding-flow";
import { draftFrom } from "../src/lib/app/draft";

class Mem {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

const T = Date.parse("2026-12-01T12:00:00Z");
const SID = "11111111-2222-4333-8444-555555555555";
const OTHER_SID = "99999999-2222-4333-8444-555555555555";
const blank = draftFrom(null, null, []);
const answers = { ...blank, firstName: "Sam", birthday: "1998-04-12", gender: "man", interestedIn: ["women"] };
const basics = { firstName: "Sam", birthday: "1998-04-12", gender: "man", interestedIn: ["women"] };

/** The tab that asked for a code, and the browser-wide storage it leaves behind. */
function asked(email = "sam@example.test", now = T) {
  const tab = new Mem(), local = new Mem();
  tab.setItem(GUEST_KEY, JSON.stringify({ d: { ...answers, job: "not asked before the email" }, step: 1 }));
  tab.setItem(PENDING_CODE_KEY, pendingCodeValue(email, now));
  saveHandoff(tab, local, email, SID, now);
  return { tab, local };
}
const stored = (local: Mem) => JSON.parse(local.getItem(HANDOFF_KEY) ?? "null");

// What is written: the address, the funnel session id, the time and the four first answers. Nothing else.
assert.deepEqual(stored(asked().local), { email: "sam@example.test", sid: SID, at: T, d: basics });
{
  const tab = new Mem(), local = new Mem();
  saveHandoff(tab, local, "sam@example.test", SID, T);
  tab.setItem(GUEST_KEY, JSON.stringify({ d: blank, step: 0 }));
  saveHandoff(tab, local, "sam@example.test", SID, T);
  assert.equal(local.data.size, 0, "no answers, nothing to leave behind");
}

// Match: the link's new tab gets the answers and the session id, once.
{
  const { local } = asked();
  const link = new Mem();
  assert.equal(receiveHandoff(link, local, "Sam@Example.test", true, T + 60_000), SID, "same address, any capitals");
  const got = parseGuestSaved(link.getItem(GUEST_KEY));
  assert.equal(got?.step, 1);
  assert.equal(got?.flow, "age_first", "the link's tab is a new-flow guest (answers with a name still skip name + who)");
  assert.deepEqual(got?.d, { ...blank, ...basics }, "a whole draft, with only the first answers filled");
  assert.equal(local.getItem(HANDOFF_KEY), null, "removed once adopted");
  assert.equal(receiveHandoff(new Mem(), local, "sam@example.test", true, T + 61_000), null);
}

// Mismatch (shared computer): nothing moves, and it stays for the person who asked.
{
  const { local } = asked();
  const other = new Mem();
  assert.equal(receiveHandoff(other, local, "alex@example.test", true, T + 60_000), null);
  assert.equal(other.data.size, 0);
  assert.equal(stored(local).email, "sam@example.test");
}
// Mismatch in the very tab that asked (someone else signed in, then it was reloaded): its answers are removed.
{
  const { tab, local } = asked();
  assert.equal(receiveHandoff(tab, local, "alex@example.test", true, T + 60_000), null);
  assert.equal(tab.getItem(GUEST_KEY), null);
  assert.equal(tab.getItem(PENDING_CODE_KEY), null);
}

// Expiry: at most an hour, and the leftover is deleted on sight. A clock that went backwards is not trusted either.
assert.ok(HANDOFF_TTL_MS <= 60 * 60_000);
assert.ok(readHandoff(asked().local, T + HANDOFF_TTL_MS - 1));
for (const now of [T + HANDOFF_TTL_MS, T - 1]) {
  const { local } = asked();
  const link = new Mem();
  assert.equal(receiveHandoff(link, local, "sam@example.test", true, now), null);
  assert.equal(link.data.size, 0);
  assert.equal(local.data.size, 0, "expired: deleted");
}
for (const bad of ["nope", "null", "{}", '{"d":{}}', JSON.stringify({ email: "sam@example.test", sid: "x", at: T, d: basics }), JSON.stringify({ sid: SID, at: T, d: basics }), JSON.stringify({ email: "sam@example.test", sid: SID, d: basics })]) {
  const local = new Mem();
  local.setItem(HANDOFF_KEY, bad);
  assert.equal(readHandoff(local, T), null, bad);
  assert.equal(local.data.size, 0, bad);
}

// Already filled profile: no answers move; the visit is still continued and the handoff used up.
{
  const { local } = asked();
  const link = new Mem();
  assert.equal(receiveHandoff(link, local, "sam@example.test", false, T + 60_000), SID);
  assert.equal(link.getItem(GUEST_KEY), null);
  assert.equal(local.data.size, 0);
}

// Typed code, same tab: the tab's own answers are untouched, and the handoff is cleared.
{
  const { tab, local } = asked();
  const before = tab.getItem(GUEST_KEY);
  assert.equal(receiveHandoff(tab, local, "sam@example.test", true, T + 60_000), null);
  assert.equal(tab.getItem(GUEST_KEY), before);
  assert.equal(local.data.size, 0);
}
// A tab that only has an empty guest form (opened from the failed-link page) still gets the answers.
{
  const { local } = asked();
  const tab = new Mem();
  tab.setItem(GUEST_KEY, JSON.stringify({ d: blank, step: 0 }));
  assert.equal(receiveHandoff(tab, local, "sam@example.test", true, T + 60_000), SID);
  assert.equal(parseGuestSaved(tab.getItem(GUEST_KEY))?.d.firstName, "Sam");
}

// Resend: a real new email starts the hour again; a repeat the server would refuse (under 45 s) does not.
{
  const { tab, local } = asked();
  saveHandoff(tab, local, "sam@example.test", SID, T + 10_000);
  assert.equal(stored(local).at, T);
  saveHandoff(tab, local, "sam@example.test", SID, T + 60_000);
  assert.equal(stored(local).at, T + 60_000);
  saveHandoff(tab, local, "alex@example.test", SID, T + 61_000);
  assert.deepEqual([stored(local).email, stored(local).at], ["alex@example.test", T + 61_000], "the latest address replaces the earlier one");
}

// Editing an answer after asking updates this tab's handoff without extending it; never recreates or touches another tab's.
{
  const { local } = asked();
  refreshHandoff(local, SID, { ...answers, firstName: "Samuel" }, T + 60_000);
  assert.deepEqual([stored(local).d.firstName, stored(local).at, stored(local).email], ["Samuel", T, "sam@example.test"]);
  refreshHandoff(local, OTHER_SID, blank, T + 60_000);
  assert.equal(stored(local).d.firstName, "Samuel");
  dropHandoff(local);
  refreshHandoff(local, SID, answers, T + 60_000);
  assert.equal(local.data.size, 0, "once used elsewhere, the tab left open does not write it back");
}

// Wiring.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const flow = read("../src/app/onboarding/flow.tsx");
assert.match(flow, /useLayoutEffect\(\(\) => \{[\s\S]{0,400}receiveHandoff\(/, "picked up before any effect counts the visit");
assert.match(flow, /startStep === 0 && basicsBlank\(basicsOf\(initial\)\)/, "only onto a still blank profile");
assert.match(flow, /adoptFunnelSessionId\(sid\)/);
const account = read("../src/app/onboarding/account-step.tsx");
assert.match(account, /sent === initial \|\| sent\.error \|\|[\s\S]{0,500}saveHandoff\(/, "written only for a requested code");
assert.match(account, /function forgetPendingCode\(\) \{[\s\S]{0,300}dropHandoff\(/, "Change email forgets it");
console.log("link handoff checks ok");
