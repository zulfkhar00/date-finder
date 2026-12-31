"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import dynamic from "next/dynamic";
import { PhotoManager } from "@/components/app/photo-manager";
import { StepFields } from "@/components/app/step-fields";
import { payloadFor, type Draft } from "@/lib/app/draft";
import { adoptGuestAnswers, advanceStep, giveConsent, saveBasics, saveNameWho, saveStep } from "@/lib/app/actions";
import { CONSENT_STATEMENT, CONSENT_STEP, stepSchemas } from "@/lib/app/domain";
import type { Photo } from "@/lib/app/data";
import { adoptFunnelSessionId, captureAttribution, getFunnelSessionId, trackEvent } from "@/lib/attribution-client";
import { AGE_FIRST, GUEST_KEY, NETWORK_ERROR, PENDING_CODE_KEY, accountCopy, ageForCheckout, primaryLabel, basicsBlank, basicsOf, guestAnsweredNameWho, mergeGuestBasics, parseGuestSaved, withTimeout } from "@/lib/app/onboarding-flow";
import { decidePop, leaveOnboardingTarget, stepFromState, stepState } from "@/lib/app/step-history";
import { readHandoff, receiveHandoff, refreshHandoff } from "@/lib/app/link-handoff";
import { AccountStep } from "./account-step";
import { CountryNotice } from "@/components/country-notice";
import { CountryBlocked } from "@/components/app/country-blocked";
import { COUNTRY_BLOCKED_CODE } from "@/lib/paid-countries";
import { CHECKOUT_PAUSED_CONTINUE, CHECKOUT_PAUSED_COPY, CHECKOUT_PAUSED_RECHECK, CHECKOUT_PAUSED_TITLE } from "@/lib/checkout-paused";
import { CHECKOUT_FRESH_LINK, CHECKOUT_UNAVAILABLE_COPY, CHECKOUT_UNAVAILABLE_LINK, FREE_PACK_HREF, isCheckoutUnavailable } from "@/lib/checkout-unavailable";
import { readCheckoutResponse, type EmbeddedPayment as Payment } from "@/lib/checkout-presentation";

/** The browser's IANA zone, sent silently with the basics (the server validates it). Undefined when the browser will not say. */
function browserTimezone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

// Stripe.js only loads when the payment step opens.
const EmbeddedPayment = dynamic(() => import("@/components/embedded-payment").then((m) => m.EmbeddedPayment), { ssr: false });

type StepKey = "basics" | "you" | "apps" | "about" | "type" | "photos" | "consent" | "pay";
type StepDef = { key: StepKey; title: string; sub?: string; event?: "ob_apps" | "ob_about" | "ob_type" | "ob_photos" | "ob_consent" | "ob_pay" };
// Everything but the birthday and the consent box is optional. "One field first": the first screen asks only the
// birthday (the 18+ gate); name and who-you-want come right after the email code. The questions that matter most
// come first; the photo upload is last so nobody has to find photos before they have an account and a profile.
const STEPS: StepDef[] = [
  { key: "basics", title: "A bit about you", sub: "We create your dating profiles and run them for you. To start, we only need your birthday (18+)." },
  { key: "you", title: "A bit more about you", sub: "Optional. Your first name, and who you want to meet." },
  { key: "apps", title: "Which apps?", sub: "Optional. We create your profile on each one you pick and run it for you. You just show up.", event: "ob_apps" },
  { key: "about", title: "What do you do?", sub: "Optional. Your profile bio comes from this.", event: "ob_about" },
  { key: "type", title: "What's your type?", sub: "Optional. Who you want to meet, and what's a no.", event: "ob_type" },
  { key: "photos", title: "Add your photos", sub: "Optional. Profiles do better with a few real photos of you, best one first. You can also add them later in Profile.", event: "ob_photos" },
  { key: "consent", title: "One last thing", sub: "Please read this before we start.", event: "ob_consent" },
  { key: "pay", title: "Activate your profile", event: "ob_pay" }
];
const LAST_FORM = CONSENT_STEP;
// Visitors who are not signed in give their birthday first; the email code comes at this step (the name + who step once signed in).
const GUEST_ACCOUNT_STEP = 1;
// Funnel detail on ob_basics_done, so "one field first" can be compared with the old one-screen basics (rows without it).
const BIRTHDAY_DETAIL = { flow: AGE_FIRST, fields: "birthday" } as const;
const NAME_WHO_DETAIL = { flow: AGE_FIRST, fields: "name_who" } as const;

export function OnboardingFlow({ guest, email, draft: initial, photos: initialPhotos, startStep, paid, paidOffered = true, paymentsPaused = false }: { guest: boolean; email: string; draft: Draft; photos: Photo[]; startStep: number; paid: boolean; paidOffered?: boolean; paymentsPaused?: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState(startStep);
  const [d, setD] = useState(initial);
  const [photoCount, setPhotoCount] = useState(initialPhotos.length);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const opening = useRef(false);
  const adopting = useRef(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [birthdayError, setBirthdayError] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [payment, setPayment] = useState<Payment | null>(null);
  // Paid service is only offered in some countries (PAID_COUNTRIES). The server decides; a 403 from /api/checkout also lands here.
  const [countryBlocked, setCountryBlocked] = useState(!paidOffered);
  // The payment page could not be opened: the free starter pack becomes the main button.
  const [checkoutDown, setCheckoutDown] = useState(false);
  // Stripe is not taking charges: say so, keep the person moving, and still let them check again.
  const [paused, setPaused] = useState(paymentsPaused);
  // Session of a payment screen the person came back from. It may be one that never loaded.
  const [leftSession, setLeftSession] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tracked = useRef(false);

  // The emailed sign-in link opens in a tab with none of the guest's answers. A layout effect, so what the first tab
  // left for this address is picked up before this tab counts anything or reads its own storage.
  useLayoutEffect(() => {
    try {
      if (guest) { readHandoff(window.localStorage); return; } // only deletes an expired leftover
      const sid = receiveHandoff(window.sessionStorage, window.localStorage, email, startStep === 0 && basicsBlank(basicsOf(initial)));
      if (!sid) return;
      adoptFunnelSessionId(sid);
      trackEvent("reserve_step_3", { oncePerSession: true });
    } catch { /* storage unavailable */ }
  }, [guest, email, startStep, initial]);
  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    trackEvent("reserve_start", { oncePerSession: true });
  }, []);
  useEffect(() => { heading.current?.focus(); }, [step]);
  // Browser back/forward (phone back gesture, Android back key) moves between the questions instead of leaving onboarding.
  const depth = useRef(0);
  const stepNow = useRef(step);
  const busyNow = useRef(false);
  useEffect(() => { stepNow.current = step; busyNow.current = busy; });
  useEffect(() => {
    // One history entry per screen. Keep the current entry's state in line with what is shown (resume, restored answers).
    if (stepFromState(window.history.state) !== step) window.history.replaceState({ ...(window.history.state ?? {}), ...stepState(step) }, "");
  }, [step]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const decision = decidePop(stepNow.current, e.state, LAST_FORM, busyNow.current);
      if (decision.action === "stay") window.history.pushState(stepState(stepNow.current), "");
      else if (decision.action === "go") { depth.current += decision.step > stepNow.current ? 1 : -1; setStep(decision.step); setError(""); }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  function goTo(n: number) {
    window.history.pushState(stepState(n), "");
    depth.current += 1;
    setStep(n);
  }
  function goBack() {
    setError("");
    if (step > LAST_FORM) { router.push("/home"); return; }
    if (depth.current > 0) { window.history.back(); return; }
    if (step > 0) { setStep((s) => s - 1); return; }
    // First screen: nothing earlier to show, so Back leaves onboarding (to where the visitor came from, else the landing page).
    if (leaveOnboardingTarget({ historyLength: window.history.length, referrer: document.referrer, origin: window.location.origin }) === "back") window.history.back();
    else router.push("/");
  }
  // One funnel event per screen shown (once per tab session), so the next report shows where each step loses people.
  const viewed = STEPS[step]?.event;
  useEffect(() => { if (viewed && !guest) trackEvent(viewed, { oncePerSession: true }); }, [viewed, guest]);
  // A guest who reloads (or comes back from their mail app) keeps their answers for this tab session.
  const [ready, setReady] = useState(false);
  /* Reads sessionStorage, which only exists in the browser, so it has to run after hydration. */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      // Signed in (the code step can be unmounted before it clears this itself).
      if (!guest) window.sessionStorage.removeItem(PENDING_CODE_KEY);
      const saved = parseGuestSaved(window.sessionStorage.getItem(GUEST_KEY));
      if (guest) {
        if (saved) { setD(saved.d); setStep(Math.min(Math.max(saved.step, 0), GUEST_ACCOUNT_STEP)); }
      } else if (saved) {
        // This tab reached the email screen as a guest and is now signed in, so the code step is done, whichever
        // screen the account resumes on and whether or not the answers below can be saved.
        if (saved.step >= GUEST_ACCOUNT_STEP) trackEvent("reserve_step_3", { oncePerSession: true });
        // Signed in with the first answers still in this tab: put them back on screen instead of asking again.
        setD((x) => mergeGuestBasics(x, saved));
        // Setting the session cookie makes Next re-render this page as a member before the code step's
        // onSignedIn can run, so the answers are saved here as well (once, only onto a still-blank profile).
        if (startStep === 0 && !adopting.current) {
          adopting.current = true;
          void (async () => {
            let ok = false;
            // Answers from the old one-screen basics already hold the name and who: that screen is not asked again.
            const skipYou = guestAnsweredNameWho(saved);
            for (let attempt = 0; attempt < 2 && !ok; attempt++) ok = await withTimeout(adoptGuestAnswers(basicsOf(saved.d), browserTimezone(), skipYou)).then((r) => r.ok, () => false);
            if (!ok) return; // stays on the first screen with the answers filled in; Continue saves them
            try { window.sessionStorage.removeItem(GUEST_KEY); } catch { /* storage unavailable */ }
            if (stepNow.current === 0) setStep(skipYou ? 2 : 1);
          })();
        }
      }
    } catch { /* storage unavailable */ }
    setReady(true);
  }, [guest, startStep]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!guest || !ready) return;
    try { window.sessionStorage.setItem(GUEST_KEY, JSON.stringify({ d, step, flow: AGE_FIRST })); } catch { /* storage unavailable */ }
    try { refreshHandoff(window.localStorage, getFunnelSessionId(), d); } catch { /* storage unavailable */ }
    if (step === GUEST_ACCOUNT_STEP) trackEvent("reserve_step_2", { oncePerSession: true });
  }, [guest, ready, d, step]);

  const def = STEPS[step];
  const set = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setError(""); setBirthdayError(""); };
  const progress = Math.round(((step + 1) / STEPS.length) * 100);

  async function next() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setError("");
    try {
      if (guest && def.key === "basics") {
        // Not signed in yet: check the birthday here (the only question on this screen), keep it in the page, save it after the email code.
        for (const k of ["birthday"] as const) {
          const parsed = stepSchemas[k].safeParse(payloadFor(k, d));
          if (!parsed.success) {
            const message = parsed.error.issues[0]?.message ?? "Check your answers.";
            // Say it next to the field and move the cursor there, not in a line below the fold.
            if (k === "birthday") { setBirthdayError(message); document.querySelector<HTMLInputElement>('input[type="date"]')?.focus(); } else setError(message);
            return;
          }
        }
      } else if (def.key === "basics") {
        // A member still on the first screen (the save after the code did not go through): the birthday, and whatever else the draft holds.
        const r = await withTimeout(saveBasics(basicsOf(d), step + 1, browserTimezone()));
        if (!r.ok) { setError(r.error); return; }
        try { window.sessionStorage.removeItem(GUEST_KEY); } catch { /* storage unavailable */ }
      } else if (def.key === "you") {
        const r = await withTimeout(saveNameWho({ firstName: d.firstName, gender: d.gender, interestedIn: d.interestedIn }, step + 1));
        if (!r.ok) { setError(r.error); return; }
      } else if (def.key === "photos") {
        const r = await withTimeout(advanceStep(step + 1));
        if (!r.ok) { setError(r.error); return; }
      } else if (def.key === "consent") {
        const r = await withTimeout(giveConsent(agreed));
        if (!r.ok) { setError(r.error); return; }
        trackEvent("onboarding_complete", { oncePerSession: true });
        trackEvent("ob_consent_ok", { oncePerSession: true });
        if (paid) { router.replace("/home"); return; }
      } else if (def.key !== "pay") {
        const r = await withTimeout(saveStep(def.key, payloadFor(def.key, d), step + 1));
        if (!r.ok) { setError(r.error); return; }
      }
      // The first screen was accepted (checked here for a guest, saved for a member), then the name + who one (an answered or
      // skipped screen both count as passed only when it was saved). Once per session each, whatever Back does.
      if (def.key === "basics") trackEvent("ob_basics_done", { oncePerSession: true, detail: BIRTHDAY_DETAIL });
      if (def.key === "you" && !isBlank) trackEvent("ob_basics_done", { oncePerSession: true, onceKey: "name_who", detail: NAME_WHO_DETAIL });
      goTo(Math.min(step + 1, STEPS.length - 1));
    } catch {
      // Dropped connection or a save that never answered: say so and keep the answers on screen.
      setError(NETWORK_ERROR);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  // The email code checked out: save the first answers onto the new account, then reload as a member.
  async function signedIn() {
    // Two tries. If both fail the answers stay in this tab and are shown again on the first member screen.
    let saved = false;
    for (let attempt = 0; attempt < 2 && !saved; attempt++) {
      saved = await withTimeout(adoptGuestAnswers(basicsOf(d), browserTimezone())).then((r) => r.ok, () => false);
    }
    if (saved) { try { window.sessionStorage.removeItem(GUEST_KEY); } catch { /* storage unavailable */ } }
    trackEvent("reserve_step_3", { oncePerSession: true });
    router.refresh();
  }

  async function openCheckout(replaceSessionId?: string) {
    if (opening.current) return;
    opening.current = true;
    setBusy(true); setError(""); setCheckoutDown(false);
    const pref = d.interestedIn.length === 1 && d.interestedIn[0] !== "nonbinary" ? d.interestedIn[0] : "all_genders";
    try {
      const res = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutMode: "embedded", replaceSessionId, ageConfirmed: true, termsAccepted: true, email, city: d.city.trim(),
          datingPreference: pref, relationshipGoal: d.lookingFor || "meaningful", dateFrequency: "twice_monthly",
          onboarding: { name: d.firstName.trim(), age: ageForCheckout(d.birthday), apps: d.apps, ageMin: Number(d.ageMin) || 18, ageMax: Number(d.ageMax) || 99, interests: d.interests.filter(Boolean).join(", ").slice(0, 300) },
          attribution: captureAttribution(), funnelSessionId: getFunnelSessionId()
        })
      });
      const result = await res.json().catch(() => ({}));
      if (result.paused === true) { setPaused(true); setLeftSession(null); return; }
      setPaused(false);
      if (isCheckoutUnavailable(res.status, result.code)) { setCheckoutDown(true); setError(CHECKOUT_UNAVAILABLE_COPY); return; }
      if (res.status === 403 && result.code === COUNTRY_BLOCKED_CODE) { setCountryBlocked(true); return; }
      if (!res.ok) throw new Error(result.error || "Checkout could not open.");
      const checkout = readCheckoutResponse(result);
      if (checkout.mode === "embedded") setPayment(checkout); else window.location.assign(checkout.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not open. Please try again.");
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  // Every screen has a working Back: the first leaves onboarding, the activation step (profile already saved) goes to Home.
  const canBack = !busy && !photoBusy;
  // Only the consent box is required. Every other step can be skipped.
  const canContinue = def.key === "consent" ? agreed : def.key === "photos" ? !photoBusy : true;
  const isBlank =
    def.key === "basics" ? d.birthday === "" :
    def.key === "you" ? d.firstName.trim() === "" && !d.gender && d.interestedIn.length === 0 :
    def.key === "photos" ? photoCount === 0 :
    def.key === "about" ? !d.job.trim() && !d.heightCm && d.interests.every((x) => !x.trim()) :
    def.key === "type" ? !d.city.trim() && !d.ageMin && !d.ageMax && !d.lookingFor && d.dealbreakers.every((x) => !x.trim()) :
    def.key === "apps" ? d.apps.length === 0 : false;

  if (payment) return (
    <div className="ob"><div className="ob-body"><div className="panel reserve-form"><EmbeddedPayment payment={payment} onBack={() => { setLeftSession(payment.sessionId); setPayment(null); }} onRetry={(id) => { setLeftSession(id); setPayment(null); void openCheckout(id); }} /></div></div></div>
  );

  const accountStep = guest && step === GUEST_ACCOUNT_STEP;
  return (
    <div className="ob">
      <div className="ob-top">
        <button type="button" className="ob-back" onClick={goBack} disabled={!canBack} aria-label="Back"><ArrowLeft size={24} /></button>
        <div className="ob-bar" role="progressbar" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-label={`Step ${step + 1} of ${STEPS.length}`}><span style={{ width: `${progress}%` }} /></div>
        {guest ? <a href="/login" className="ob-signin">Sign in</a> : null}
      </div>
      {accountStep ? (
        <div className="ob-body">
          <h1 ref={heading} tabIndex={-1} style={{ outline: "none" }}>{accountCopy(codeSent).title}</h1>
          <p className="app-sub">{accountCopy(codeSent).sub}</p>
          <AccountStep onSignedIn={signedIn} onCodeSent={setCodeSent} />
          <p className="app-fine" style={{ marginTop: 16, textAlign: "center" }}>Already have an account? <a href="/login">Sign in</a></p>
        </div>
      ) : (
      <form className="ob-body" onSubmit={(e) => { e.preventDefault(); if (def.key === "pay") void openCheckout(); else if (canContinue) void next(); }}>
        <h1 ref={heading} tabIndex={-1} style={{ outline: "none" }}>{def.key === "pay" && paused && !countryBlocked ? CHECKOUT_PAUSED_TITLE : def.title}</h1>
        {def.sub ? <p className="app-sub">{def.sub}</p> : null}
        {step === 0 && !paidOffered ? <CountryNotice className="app-card ob-country" show /> : null}
        <div style={{ marginTop: 22 }}>
          {def.key === "photos" ? <PhotoManager initial={initialPhotos} onChange={(p) => setPhotoCount(p.length)} onBusyChange={setPhotoBusy} /> :
           def.key === "consent" ? (
            <>
              <div className="ob-consent"><ShieldCheck size={26} aria-hidden style={{ marginBottom: 8 }} /><p>{CONSENT_STATEMENT}</p></div>
              <label className="ob-check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>I understand and agree. I&rsquo;m 18 or older, and any photos I add are of me.</span></label>
              <p className="app-fine">See the <a href="/terms" target="_blank" rel="noreferrer">terms</a> and <a href="/privacy" target="_blank" rel="noreferrer">privacy note</a>. You can delete everything from your profile any time.</p>
            </>
           ) : def.key === "pay" && countryBlocked ? (
            <CountryBlocked />
           ) : def.key === "pay" && paused ? (
            <div className="app-card" role="status"><p style={{ fontWeight: 700 }}>{CHECKOUT_PAUSED_COPY}</p></div>
           ) : def.key === "pay" ? (
            <>
              <div className="app-card"><Lock size={22} aria-hidden /><p style={{ marginTop: 8, fontWeight: 700 }}>Your profile is saved.</p><p className="app-sub">Next is a one-time early-access payment, handled by Stripe. You see the exact price and what it covers before you pay anything.</p></div>
            </>
           ) : def.key === "basics" ? (
            <StepFields step="birthday" d={d} set={set} compact error={birthdayError} />
           ) : def.key === "you" ? (
            <div style={{ display: "grid", gap: 22 }}>
              <StepFields step="name" d={d} set={set} compact />
              <StepFields step="who" d={d} set={set} />
            </div>
           ) : <StepFields step={def.key} d={d} set={set} />}
        </div>
        <div className="ob-foot" style={{ marginTop: 26 }}>
          {error ? <p className="app-error" role="alert">{error}</p> : null}
          {def.key === "pay" && countryBlocked ? (
            <button type="button" className="app-btn" onClick={() => router.replace("/home")}>Take me to my home</button>
          ) : def.key === "pay" && paused ? (
            <>
              <button type="button" className="app-btn" onClick={() => router.replace("/home")} disabled={busy}>{CHECKOUT_PAUSED_CONTINUE}</button>
              <button type="submit" className="app-link" disabled={busy} aria-busy={busy}>{busy ? "Checking…" : CHECKOUT_PAUSED_RECHECK}</button>
            </>
          ) : def.key === "pay" && checkoutDown ? (
            <>
              <button type="button" className="app-btn" onClick={() => router.replace(FREE_PACK_HREF)} disabled={busy}>{CHECKOUT_UNAVAILABLE_LINK}</button>
              <button type="submit" className="app-link" disabled={busy} aria-busy={busy}>{busy ? "Opening checkout…" : "Try checkout again"}</button>
            </>
          ) : def.key === "pay" && leftSession ? (
            <>
              <button type="submit" className="app-btn" disabled={busy} aria-busy={busy}>{busy ? "Opening checkout…" : "Continue to checkout"}</button>
              <button type="button" className="app-link" onClick={() => void openCheckout(leftSession)} disabled={busy}>{CHECKOUT_FRESH_LINK}</button>
              <button type="button" className="app-link" onClick={() => router.replace(FREE_PACK_HREF)} disabled={busy}>{CHECKOUT_UNAVAILABLE_LINK}</button>
            </>
          ) : def.key === "pay" ? (
            <>
              <button type="submit" className="app-btn" disabled={busy} aria-busy={busy}>{busy ? <><span className="app-spinner" aria-hidden /> Opening checkout…</> : <><Lock size={18} aria-hidden /> Continue to checkout</>}</button>
              <button type="button" className="app-link" onClick={() => router.replace("/home")} disabled={busy}>Not now, take me to my home</button>
            </>
          ) : (
            <button type="submit" className="app-btn" disabled={busy || !canContinue} aria-busy={busy}>
              {busy ? <><span className="app-spinner" aria-hidden /> Saving…</> : primaryLabel(def.key, isBlank)}
            </button>
          )}
        </div>
      </form>
      )}
    </div>
  );
}
