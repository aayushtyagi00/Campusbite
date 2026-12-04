function supabaseOrigins() {
  const origins = new Set<string>();
  for (const url of [process.env.SUPABASE_URL, process.env.STUDENT_SUPABASE_URL]) {
    if (!url || !URL.canParse(url)) continue;
    const { origin, protocol } = new URL(url);
    if (protocol !== "http:" && protocol !== "https:") continue;
    origins.add(origin);
  }
  return [...origins];
}

const restrictedContentPolicy = "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'";

export function fallbackContentSecurityPolicy(path: string) {
  if (path.startsWith("/api/vendor-documents/")) return restrictedContentPolicy + "; sandbox";
  // SHA-256 of the self-contained stylesheet in public/offline.html.
  if (path === "/offline.html") return restrictedContentPolicy + "; style-src 'sha256-xXCGYjtb3P/8s5cmZ0403Z+0rMKxoa6kHbimBVvOrco='";
  if (path === "/sw.js") return restrictedContentPolicy + "; connect-src 'self'";
  if (/^\/(?:api|auth)(?:\/|$)/.test(path) || path === "/manifest.webmanifest" ||
      path === "/googlec5ccf7b4f0200425.html" || /^\/(?:food|icons)\/[^/]+\.(?:jpe?g|png)$/.test(path)) {
    return restrictedContentPolicy;
  }
  return null;
}

export function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  const challenge = "https://challenges.cloudflare.com";
  const checkout = "https://checkout.razorpay.com";
  const supabase = supabaseOrigins();
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' ${challenge} ${checkout}${dev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'", // Next's App Router sets inline styles for the navigation announcer.
    ["img-src 'self' data: blob: https://cdn.razorpay.com", ...supabase].join(" "),
    "font-src 'self'",
    [`connect-src 'self' ${challenge} ${checkout} https://api.razorpay.com`, ...supabase, ...supabase.map(origin => origin.replace(/^http/, "ws"))].join(" "),
    `frame-src ${challenge} ${checkout} https://api.razorpay.com`,
    "worker-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
