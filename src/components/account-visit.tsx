"use client";

import { createContext, useContext, useEffect, useState } from "react";

function requestProfile() {
  const controller = new AbortController();
  const response = fetch("/account/profile", {
    cache: "no-store", mode: "same-origin", redirect: "error", signal: controller.signal,
  }).catch(() => null);
  return { controller, response };
}

// A tap starts a single request in parallel with the route change. Hand it to
// the destination once, never to a later visit or to a speculative prefetch.
function createVisit() {
  let pending: ReturnType<typeof requestProfile> | undefined;
  function cancel() {
    pending?.controller.abort();
    pending = undefined;
  }
  function begin() {
    cancel();
    pending = requestProfile();
  }
  function take() {
    const request = pending ?? requestProfile();
    pending = undefined;
    return request;
  }
  return { begin, take, cancel };
}

const AccountVisit = createContext<ReturnType<typeof createVisit> | null>(null);
export function useAccountVisit() {
  const visit = useContext(AccountVisit);
  if (!visit) throw new Error("Missing student navigation");
  return visit;
}

export function AccountVisitProvider({ children }: { children: React.ReactNode }) {
  const [visit] = useState(createVisit);
  useEffect(() => {
    // Capture runs before Link.onNavigate. A superseding interaction, history
    // traversal or tab switch discards any unclaimed request.
    const events = ["click", "submit", "popstate", "pagehide", "visibilitychange"];
    for (const event of events) window.addEventListener(event, visit.cancel, true);
    return () => {
      visit.cancel();
      for (const event of events) window.removeEventListener(event, visit.cancel, true);
    };
  }, [visit]);
  return <AccountVisit.Provider value={visit}>{children}</AccountVisit.Provider>;
}
