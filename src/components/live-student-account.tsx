"use client";
import { PushControl } from "./push-control";
import { Challenge } from "./challenge";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { saveStudentProfile, studentAuth } from "@/lib/student-auth-actions";
import type { StudentProfile } from "@/lib/student-profile";
import { useAccountVisit } from "./account-visit";
import { Back, Notice } from "./ui";

type Account = { email: string; profile: StudentProfile };
type AccountState = Account | "loading" | "guest" | "error";

export function AccountDetails() {
  const visit = useAccountVisit();
  const [state, setState] = useState<AccountState>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let pending: AbortController | undefined;
    async function check() {
      pending?.abort();
      const request = visit.take();
      pending = request.controller;
      const { signal } = pending;
      try {
        const response = await request.response;
        if (!response?.ok) throw new Error("Account unavailable");
        const result: AccountState = response.status === 204 ? "guest" : await response.json();
        if (!signal.aborted) setState(result);
      } catch {
        if (!signal.aborted) setState("error");
      }
    }
    // Another tab can sign out or change students. Clear the form before
    // the browser freezes this document, then verify again on return.
    function hide() {
      pending?.abort();
      pending = undefined;
      flushSync(() => setState("loading"));
    }
    function restore() {
      if (!document.hidden && !pending) void check();
    }
    function visibility() {
      if (document.hidden) hide();
      else restore();
    }
    restore();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      pending?.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [attempt, visit]);

  if (state === "loading") return <p role="status">Loading account…</p>;
  if (state === "error") return <>
    <p role="alert">CampusBite could not check your session. Try again to load your account.</p>
    <button className="button" onClick={() => { setState("loading"); setAttempt(value => value + 1); }}>Try again</button>
  </>;
  if (state === "guest") return <Link className="button" href="/sign-in" prefetch={false}>Sign in or register</Link>;
  return <LiveStudentAccount key={state.email} section="account" email={state.email} profile={state.profile} />;
}

type Operation = Parameters<typeof studentAuth>[0];

export function LiveStudentAccount({ section, email, profile, returnTo, googleError, confirmationError, deviceLogout, siteKey }: {
  section: string; email?: string; profile?: StudentProfile; returnTo?: string; googleError?: boolean;
  confirmationError?: boolean; deviceLogout?: boolean; siteKey?: string;
}) {
  const [step, setStep] = useState<Operation>("sign-in");
  const [address, setAddress] = useState("");
  const [message, setMessage] = useState(deviceLogout ? "Signed out on this device. The provider could not confirm session revocation."
    : googleError ? "Google sign-in could not be completed."
    : confirmationError ? "This email confirmation link could not be used. Use the verification code in the original browser or request a new email." : "");
  const [pending, setPending] = useState(false);
  const [challengeVersion, setChallengeVersion] = useState(0);
  const [signInChallenge, setSignInChallenge] = useState(false);
  async function run(operation: Operation, form = new FormData()) {
    setPending(true);
    setMessage("");
    if (returnTo) form.set("returnTo", returnTo);
    try {
      const result = await studentAuth(operation, form);
      if (result.error) setMessage(result.error);
      if (result.challenge) setSignInChallenge(true);
      if (result.next) {
        setAddress(String(form.get("email") ?? ""));
        setStep(result.next);
        setMessage("Check your email for a verification code.");
      }
    } catch (error) {
      unstable_rethrow(error);
      setMessage("Could not complete the account request. Please try again.");
    } finally {
      setPending(false);
      if (operation === "sign-up" || (operation === "sign-in" && signInChallenge)) setChallengeVersion(version => version + 1);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(step, new FormData(event.currentTarget));
  }
  if (section === "account") return <>
    {email && <PushControl audience="student" />}
    <p>{email}</p>
    {profile && <form className="stack" onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setPending(true);
      try { const result = await saveStudentProfile(form); setMessage(result.error ?? "Account settings saved."); }
      catch { setMessage("Could not save account settings. Please try again."); }
      finally { setPending(false); }
    }}>
      <label className="field">Display name<input name="name" autoComplete="name" defaultValue={profile.name} maxLength={80} required /></label>
      <fieldset className="stack"><legend>Notification preferences</legend><p>Show alerts while My Orders is open.</p>
        <label><input name="orderAlerts" type="checkbox" defaultChecked={profile.orderAlerts} /> Order and pickup updates</label>
        <label><input name="refundAlerts" type="checkbox" defaultChecked={profile.refundAlerts} /> Refund updates</label>
      </fieldset>
      <button className="button" disabled={pending}>Save account settings</button>
    </form>}
    <button className="button secondary" disabled={pending} onClick={() => void run("sign-out")}>Sign out</button>
    {message && <Notice>{message}</Notice>}
  </>;
  const inputCode = step === "confirm";
  const password = step === "sign-in" || step === "sign-up";
  const titles = { "sign-in": "Sign in to CampusBite", "sign-up": "Create your account", confirm: "Confirm your email" } as const;
  if (!(step in titles)) return null;
  return <div className="narrow auth">
    <Back href="/">Home</Back><h1>{titles[step as keyof typeof titles]}</h1>
    <section className="panel panel-pad stack">
      {section === "sign-in" && <button className="button secondary" disabled={pending} onClick={() => void run("google")}>Continue with Google</button>}
      <form className="stack" onSubmit={submit}>
        {step === "sign-up" && <label className="field">Display name<input name="name" autoComplete="name" maxLength={80} required /></label>}
        <label className="field">Email<input type="email" name="email" autoComplete="email" required value={address} readOnly={inputCode || (pending && step === "sign-up")} onChange={event => setAddress(event.target.value)} /></label>
        {inputCode && <label className="field">Verification code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" required /></label>}
        {password && <label className="field">Password<input type="password" name="password" minLength={8} maxLength={72} autoComplete={step === "sign-in" ? "current-password" : "new-password"} required /></label>}
        {step === "sign-up" && <label className="field">Confirm password<input name="confirmation" autoComplete="new-password" type="password" minLength={8} maxLength={72} required /></label>}
        {step === "sign-up" && <p className="fineprint">Read the <Link href="/privacy-policy">Privacy Policy</Link> and <Link href="/terms-of-service">Terms of Service</Link> before creating your account.</p>}
        {step === "sign-up" && siteKey && <Challenge key={challengeVersion} siteKey={siteKey} action="student-signup" />}
        {step === "sign-in" && signInChallenge && siteKey && <Challenge key={challengeVersion} siteKey={siteKey} action="student-sign-in" />}
        <button className="button" disabled={pending}>{pending ? "Please wait…" : inputCode ? "Verify code" : step === "sign-up" ? "Create account" : "Sign in"}</button>
      </form>
      {message && <Notice>{message}</Notice>}
      {section === "sign-in" ? <div className="row between"><Link href="/recovery">Forgot password?</Link>
        <button className="text-link" disabled={pending} onClick={() => { setMessage(""); setStep(step === "sign-in" ? "sign-up" : "sign-in"); }}>{step === "sign-in" ? "Create account" : "Back to sign in"}</button></div>
        : <Link href="/sign-in">Back to sign in</Link>}
    </section>
  </div>;
}
