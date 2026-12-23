// Shared by the browser click counter (components/ui-track.tsx) and the server (lib/ui-clicks.ts). No imports: it ships to the browser.
//
// A click target is one of:
//   btn:<words>     a button, by its visible words (kept only if the words are on our generated list, lib/ui-labels.ts)
//   toggle:<words>  a checkbox, radio, switch or <summary>, the same way
//   link:<path>     a link inside the site: a public page path, or just the first path segment of any other page
//   out:<host>      a link to another site (only hosts our own pages link to), or out:mail / out:tel
//   dead:img        a picture that is not a link; dead:video, a video without controls
// Anything else is stored as "(other)". Nothing a visitor typed can be stored.

export const MAX_ITEMS = 60; // distinct page+target pairs per request
export const MAX_N = 20; // clicks per pair per request
export const OTHER = "(other)";
export const KINDS = ["click", "rage"] as const;
export type UiKind = (typeof KINDS)[number];

export const normLabel = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 48);

/** A page path as we count it: lower-case words and dashes, at most three segments, no trailing slash ("/" for the home page).
 *  Anything else (ids, capitals, file names) gives null, so it is never stored. */
export function pagePath(p: unknown): string | null {
  if (typeof p !== "string" || p.length > 200) return null;
  const v = p.length > 1 ? p.replace(/\/+$/, "") : p;
  return /^\/(?:[a-z0-9-]{1,80}(?:\/[a-z0-9-]{1,80}){0,2})?$/.test(v) ? v : null;
}

/** Plain words for a stored target, for the admin table. */
export function clickLabel(target: string): string {
  const i = target.indexOf(":");
  const type = i < 0 ? "" : target.slice(0, i);
  const v = target.slice(i + 1);
  if (type === "btn") return v === OTHER ? "a button (words not on our list)" : `“${v}” button`;
  if (type === "toggle") return v === OTHER ? "a switch or checkbox" : `“${v}” switch`;
  if (type === "link") return v === OTHER ? "a link inside the site" : `link to ${v}`;
  if (type === "out") return v === "mail" ? "email link" : v === "tel" ? "phone link" : v === OTHER ? "a link to another site" : `${v} (leaves the site)`;
  if (target === "dead:img") return "picture (not a link)";
  if (target === "dead:video") return "video (no controls)";
  return "something else";
}
