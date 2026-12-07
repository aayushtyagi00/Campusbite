import { Back } from "./ui";

export function AccountLoading() {
  return <div className="narrow">
    <h1>Your account</h1>
    <section className="panel panel-pad stack">
      <p role="status">Loading account…</p>
      <div className="student-placeholder account-placeholder" aria-hidden="true" />
    </section>
  </div>;
}

export function StallLoading() {
  return <>
    <Back href="/order-online">Choose a vendor</Back>
    <section className="menu-intro panel">
      <div className="photo student-placeholder" aria-hidden="true" />
      <div><h1>Menu</h1><p role="status">Loading menu…</p></div>
    </section>
    <div className="menu-grid space-y-section" aria-hidden="true">
      <div className="panel student-placeholder menu-placeholder" />
      <div className="panel student-placeholder menu-placeholder" />
    </div>
  </>;
}
