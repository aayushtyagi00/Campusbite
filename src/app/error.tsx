"use client";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <main className="wrap student-main" id="main">
    <section className="panel panel-pad stack">
      <h1>Something went wrong</h1>
      <p>CampusBite could not load this page.</p>
      <button className="button" onClick={retry}>Try again</button>
    </section>
  </main>;
}
