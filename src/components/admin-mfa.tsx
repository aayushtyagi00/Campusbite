"use client";

import { LoaderCircle } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { beginAdminMfa, verifyAdminMfa } from "@/lib/admin-mfa";

export function AdminMfa({ verificationRequired }: { verificationRequired: boolean }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof beginAdminMfa>>>({ message: "" });
  const [pending, setPending] = useState("");
  const submitting = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(state.factor ? "Verifying code…" : "Loading authenticator…");
    let navigating = false;
    try {
      if (!state.factor) {
        setState(await beginAdminMfa());
        return;
      }
      const error = await verifyAdminMfa(state.factor, codeInput.current?.value ?? "");
      if (error !== null) {
        setState(current => ({ ...current, message: error }));
        codeInput.current?.select();
        return;
      }
      setPending("Verified. Opening dashboard…");
      window.location.replace("/admin");
      navigating = true;
    } catch {
      setState(current => ({ ...current, message: "Could not reach the server. Check your connection and try again." }));
    } finally {
      if (!navigating) {
        submitting.current = false;
        setPending("");
      }
    }
  }

  return <section className="panel panel-pad stack admin-verification">
    <h1>Administrator verification</h1>
    {verificationRequired ? <>
      <p>Use your authenticator app to unlock the admin workspace.</p>
      <form className="stack" onSubmit={submit} aria-busy={Boolean(pending)}>
        {state.secret && <code>{state.secret}</code>}
        {state.factor && <label className="field">Authenticator code
          <input ref={codeInput} name="code" autoComplete="one-time-code" pattern="[0-9]{6}"
            maxLength={6} inputMode="numeric" readOnly={Boolean(pending)} required />
        </label>}
        <button className="button" disabled={Boolean(pending)}>
          {pending && <LoaderCircle className="mfa-spinner" size={18} aria-hidden="true" />}
          {pending || (state.factor ? "Verify code" : "Use authenticator app")}
        </button>
      </form>
      <div role="status" aria-atomic="true" className={pending || !state.message ? "sr-only" : undefined}>
        {pending || state.message}
      </div>
    </> : <p>Your authenticator is verified for this session.</p>}
  </section>;
}
