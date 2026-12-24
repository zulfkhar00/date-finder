"use client";
import { useEffect } from "react";
import { isPrivatePath } from "@/lib/analytics";
import { isInternalBrowser } from "@/lib/attribution-client";
import { MAX_ITEMS, MAX_N, normLabel, pagePath } from "@/lib/ui-target";

// Anonymous click counter for public pages: which of our buttons, links and pictures get clicked, and which get clicked again
// fast ("rage": the same thing 3 times in a row, each click within 1.2 s of the last, usually something that looks clickable but does nothing).
// No cookie, no id, nothing typed: only the page, our own button words or a link's host, batched to /api/ui.
// Off for Do Not Track, Global Privacy Control, automated browsers and our own browser (?internal=1 or a ?v= preview), like the
// page-view beacon, and off on signed-in and admin pages. The server keeps only public pages from the sitemap (src/lib/ui-clicks.ts).

const SELECTOR = "a[href],button,summary,[role=button],[role=tab],[role=switch],input[type=submit],input[type=button],input[type=checkbox],input[type=radio]";
const LETTER = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g;
const RAGE_MS = 1200;
const buf = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let last = { key: "", t: 0, count: 0 };

/** A public page as we count it, or null for signed-in, admin and odd-looking paths. */
function publicPage(pathname: string): string | null {
  const p = pagePath(pathname);
  return p && !isPrivatePath(p) ? p : null;
}

function enabled(): boolean {
  try {
    const n = navigator as Navigator & { globalPrivacyControl?: boolean };
    return !n.webdriver && n.doNotTrack !== "1" && !n.globalPrivacyControl && !isInternalBrowser();
  } catch {
    return false;
  }
}

function send(beacon: boolean) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buf.size) return;
  const items = [...buf].map(([k, n]) => { const [kind, page, target] = k.split("\u0001"); return { kind, page, target, n }; });
  buf.clear();
  const body = JSON.stringify({ items });
  try {
    if (beacon && navigator.sendBeacon?.("/api/ui", body)) return;
    void fetch("/api/ui", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {});
  } catch { /* the counts are best effort */ }
}

function add(kind: "click" | "rage", page: string, target: string) {
  const k = `${kind}\u0001${page}\u0001${target}`;
  const n = (buf.get(k) ?? 0) + 1;
  buf.set(k, n);
  if (buf.size >= MAX_ITEMS || n >= MAX_N) send(false);
  else if (!timer) timer = setTimeout(() => send(false), 30_000);
}

/** The first piece of visible text with at least two letters (skips icons, arrows and counters). */
function firstText(root: Node): string {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = normLabel(n.textContent || "");
    if ((t.match(LETTER) || []).length >= 2) return t;
  }
  return "";
}

function targetOf(el: Element): string | null {
  if (el instanceof HTMLAnchorElement) {
    const href = el.getAttribute("href") || "";
    if (/^mailto:/i.test(href)) return "out:mail";
    if (/^tel:/i.test(href)) return "out:tel";
    let u: URL;
    try { u = new URL(el.href, location.href); } catch { return null; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.origin === location.origin) return `link:${publicPage(u.pathname) ?? `/${u.pathname.split("/")[1] || ""}`}`; // other pages: first segment only, never ids or tokens
    return `out:${u.hostname.replace(/^www\./, "")}`;
  }
  const input = el instanceof HTMLInputElement ? el : null;
  const check = input?.type === "checkbox" || input?.type === "radio";
  let label = "";
  if (input && check) label = (input.labels?.[0] ? firstText(input.labels[0]) : "") || input.getAttribute("aria-label") || "";
  else if (input) label = input.value || input.getAttribute("aria-label") || "";
  else label = firstText(el) || el.getAttribute("aria-label") || el.getAttribute("title") || "";
  const toggle = check || el.tagName === "SUMMARY" || el.getAttribute("role") === "switch";
  return `${toggle ? "toggle" : "btn"}:${normLabel(label)}`;
}

function onClick(e: MouseEvent) {
  if (!e.isTrusted) return; // clicks fired by our own scripts are not visitor clicks
  const page = publicPage(location.pathname);
  const t = e.target instanceof Element ? e.target : null;
  if (!page || !t || !enabled()) return;
  const el = t.closest(SELECTOR);
  let target: string | null = null;
  if (el) target = targetOf(el);
  else {
    const m = t.closest("img,video");
    if (m instanceof HTMLImageElement) target = "dead:img";
    else if (m instanceof HTMLVideoElement && !m.controls) target = "dead:video";
  }
  if (!target) return;
  add("click", page, target);
  const key = `${page}\u0001${target}`;
  const now = performance.now();
  last = key === last.key && now - last.t < RAGE_MS ? { key, t: now, count: last.count + 1 } : { key, t: now, count: 1 };
  if (last.count === 3) add("rage", page, target);
}

const onHide = () => send(true);
const onVisibility = () => { if (document.visibilityState === "hidden") send(true); };

export function UiTrack() {
  useEffect(() => {
    document.addEventListener("click", onClick, true);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return null;
}
