"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Lock } from "lucide-react";
import { EmbeddedPayment } from "@/components/embedded-payment";
import { captureAttribution, getFunnelSessionId, trackEvent } from "@/lib/attribution-client";
import { readCheckoutResponse, type EmbeddedPayment as Payment } from "@/lib/checkout-presentation";
import { CountryBlocked } from "@/components/app/country-blocked";
import { COUNTRY_BLOCKED_CODE } from "@/lib/paid-countries";
import { CHECKOUT_PAUSED_COPY, CHECKOUT_PAUSED_RECHECK, CHECKOUT_PAUSED_TITLE } from "@/lib/checkout-paused";
import { CHECKOUT_FRESH_LINK, CHECKOUT_UNAVAILABLE_COPY, CHECKOUT_UNAVAILABLE_LINK, isCheckoutUnavailable } from "@/lib/checkout-unavailable";
import { RESUME_COPY, buildResumePayload, pollUntilPaid, type ResumeData } from "@/lib/app/resume";

type Phase = "idle" | "opening" | "paying" | "confirming" | "done";

const never = () => () => {};
/** Whether the free starter pack is on this page. False on the server, where there is no document. */
const usePackOnPage = () => useSyncExternalStore(never, () => Boolean(document.getElementById("starter-pack")), () => false);

/** "Finish setting up": the way back to paying for someone who finished onboarding and has not paid. */
export function ResumeCard({ data, paidOffered = true, paymentsPaused = false }: { data: ResumeData; paidOffered?: boolean; paymentsPaused?: boolean }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState("");
  const [countryBlocked, setCountryBlocked] = useState(!paidOffered);
  const [checkoutDown, setCheckoutDown] = useState(false);
  const [paused, setPaused] = useState(paymentsPaused);
  const [leftSession, setLeftSession] = useState<string | null>(null);
  const packOnPage = usePackOnPage();
  const opening = useRef(false);
  const sessionId = useRef<string | null>(null);

  useEffect(() => { if (!countryBlocked) trackEvent("resume_card_view", { oncePerSession: true }); }, [countryBlocked]);

  const confirm = useCallback(async (id: string | null) => {
    await pollUntilPaid(async () => {
      if (!id) return "paid";
      const r = await fetch(`/api/reservation-status?session_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      return r.ok ? ((await r.json()) as { status?: string }).status ?? null : null;
    });
    // Paid or still unconfirmed at the 10 s limit: both end in the success state. Stripe already
    // completed the payment, the webhook is just late. There is never a second pay button.
    setPhase("done");
    router.refresh();
  }, [router]);

  async function open(replaceSessionId?: string) {
    if (opening.current) return; // double tap: one request
    opening.current = true;
    setPhase("opening"); setError(""); setCheckoutDown(false);
    trackEvent("resume_card_click");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildResumePayload(data, { attribution: captureAttribution(), funnelSessionId: getFunnelSessionId() }), replaceSessionId })
      });
      const result = await res.json().catch(() => ({}));
      if (res.status === 403 && result.code === COUNTRY_BLOCKED_CODE) { setCountryBlocked(true); setPhase("idle"); return; }
      if (result.paused === true) { setPaused(true); setLeftSession(null); setPhase("idle"); return; }
      setPaused(false);
      if (isCheckoutUnavailable(res.status, result.code)) { setCheckoutDown(true); setError(CHECKOUT_UNAVAILABLE_COPY); setPhase("idle"); return; }
      if (res.status === 409) { setPhase("confirming"); void confirm(null); return; } // already paid
      if (!res.ok) throw new Error(result.error || RESUME_COPY.retry);
      const checkout = readCheckoutResponse(result);
      if (checkout.mode === "embedded") { sessionId.current = checkout.sessionId; setPayment(checkout); setPhase("paying"); }
      else window.location.assign(checkout.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : RESUME_COPY.retry);
      setPhase("idle");
    } finally {
      opening.current = false;
    }
  }

  const onComplete = useCallback(() => { setPayment(null); setPhase("confirming"); void confirm(sessionId.current); }, [confirm]);

  if (countryBlocked) return <CountryBlocked className="app-card resume-card" />;
  if (phase === "paying" && payment) {
    return <section className="app-card resume-card" aria-label="Activate NoSwipe"><EmbeddedPayment neutral payment={payment} onComplete={onComplete} onBack={() => { setLeftSession(payment.sessionId); setPayment(null); setPhase("idle"); }} onRetry={(id) => { setLeftSession(id); setPayment(null); setPhase("idle"); void open(id); }} /></section>;
  }
  if (phase === "confirming") {
    return <section className="app-card resume-card" role="status" aria-live="polite"><p style={{ fontWeight: 800 }}><span className="app-spinner" aria-hidden /> {RESUME_COPY.confirming}</p></section>;
  }
  if (phase === "done") {
    return <section className="app-card resume-card" role="status" aria-live="polite"><CheckCircle2 size={24} aria-hidden /><h2 className="resume-title">{RESUME_COPY.doneTitle}</h2><p className="app-sub">{RESUME_COPY.doneBody}</p></section>;
  }
  const busy = phase === "opening";
  if (paused) {
    return (
      <section className="app-card resume-card" aria-labelledby="resume-title">
        <h2 id="resume-title" className="resume-title">{CHECKOUT_PAUSED_TITLE}</h2>
        <p className="app-sub" role="status">{CHECKOUT_PAUSED_COPY}</p>
        <button type="button" className="app-link" style={{ display: "block", width: "100%", marginTop: 10 }} onClick={() => void open()} disabled={busy} aria-busy={busy}>{busy ? "Checking…" : CHECKOUT_PAUSED_RECHECK}</button>
        {packOnPage ? <a href="#starter-pack" className="app-link" style={{ display: "block", textAlign: "center", marginTop: 8 }}>{CHECKOUT_UNAVAILABLE_LINK}</a> : null}
      </section>
    );
  }
  return (
    <section className="app-card resume-card" aria-labelledby="resume-title">
      <h2 id="resume-title" className="resume-title">{RESUME_COPY.title}</h2>
      <p className="app-sub">{RESUME_COPY.body}</p>
      {error ? <p className="app-error" role="alert" style={{ marginTop: 10 }}>{error}</p> : null}
      <button type="button" className="app-btn" style={{ marginTop: 14 }} onClick={() => void open()} disabled={busy} aria-busy={busy}>
        {busy ? <><span className="app-spinner" aria-hidden /> {RESUME_COPY.opening}</> : <><Lock size={18} aria-hidden /> {checkoutDown ? "Try checkout again" : RESUME_COPY.button}</>}
      </button>
      {leftSession && !checkoutDown ? <button type="button" className="app-link" style={{ display: "block", width: "100%", marginTop: 8 }} onClick={() => void open(leftSession)} disabled={busy}>{CHECKOUT_FRESH_LINK}</button> : null}
      {(checkoutDown || leftSession) && packOnPage ? <a href="#starter-pack" className="app-link" style={{ display: "block", textAlign: "center", marginTop: 8 }}>{CHECKOUT_UNAVAILABLE_LINK}</a> : null}
    </section>
  );
}
