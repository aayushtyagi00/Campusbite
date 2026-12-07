"use client";

export default function AccountError({ retry }: { retry: () => void }) {
  return <div className="narrow">
    <h1>Your account</h1>
    <section className="panel panel-pad stack">
      <p role="alert">CampusBite could not check your session. Try again to load your account.</p>
      <button className="button" onClick={retry}>Try again</button>
    </section>
  </div>;
}
