"use client";

import { Back } from "@/components/ui";

export default function CatalogError({ retry }: { retry: () => void }) {
  return <>
    <Back href="/order-online">Choose a vendor</Back>
    <section className="panel panel-pad stack">
      <h1>This page could not load</h1>
      <p role="alert">Check your connection and try again.</p>
      <button className="button" onClick={retry}>Try again</button>
    </section>
  </>;
}
