// At the daily cap the starter pack is not being written, and Home has to say so.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { isQueuedForCap } from "../src/lib/starter-pack/limits";

// The component reaches server actions; "server-only" throws outside a React Server build.
const require = createRequire(import.meta.url);
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as never;
const { StarterPack } = await import("../src/components/app/starter-pack");

const now = new Date("2026-11-20T12:00:00Z");
const row = { status: "pending", last_error: "cap", next_attempt_at: "2026-11-21T00:05:00Z" };
assert.equal(isQueuedForCap(row, now), true);
assert.equal(isQueuedForCap(row, new Date("2026-11-21T00:10:00Z")), false, "due again: it is being written");
assert.equal(isQueuedForCap({ ...row, status: "generating" }, now), false);
assert.equal(isQueuedForCap({ ...row, last_error: null }, now), false);

const home = (queued: boolean) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(StarterPack, {
  pack: { status: "pending", content: null, last_error: queued ? "cap" : null, generated_at: null, queued }, apps: [], photoUrls: {}, hasCity: true, regenLeft: 3
})));
assert.match(home(true), /reached today’s limit/);
assert.doesNotMatch(home(true), /Usually takes a minute|Writing your profile/);
assert.match(home(false), /Usually takes a minute/);
console.log("queued pack checks passed");
