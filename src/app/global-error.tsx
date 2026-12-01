"use client";

export default function GlobalError({ retry }: { retry: () => void }) {
  return <html lang="en-IN"><body>
    <main><h1>CampusBite is temporarily unavailable</h1>
      <button type="button" onClick={retry}>Try again</button>
    </main>
  </body></html>;
}
