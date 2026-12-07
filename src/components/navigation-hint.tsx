"use client";

import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { StallLoading } from "./student-loading";

export function NavigationHint({ immediate = false, menu = false }: { immediate?: boolean; menu?: boolean }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  const main = menu ? document.getElementById("main") : null;
  if (main) return createPortal(<div className="stall-navigation-preview" onClick={event => event.stopPropagation()}>
    <div className="wrap"><StallLoading /></div>
  </div>, main);
  return <span className={`navigation-hint${immediate ? " navigation-hint-immediate" : ""}`} role="status"><span className="sr-only">Opening page…</span></span>;
}
