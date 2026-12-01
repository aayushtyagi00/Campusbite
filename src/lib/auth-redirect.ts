export function portalOrigin(portal: "student" | "staff") {
  const configuredHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const deploymentHost = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production" &&
    configuredHost && /^[a-z0-9.-]+\.vercel\.app$/i.test(configuredHost) ? configuredHost : null;
  const shared = process.env.CAMPUSBITE_STAFF_ORIGIN?.trim() || (deploymentHost ? "https://" + deploymentHost : undefined);
  const value = portal === "student" ? process.env.CAMPUSBITE_STUDENT_ORIGIN?.trim() || shared : shared;
  try {
    const url = new URL(value ?? "");
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
    const host = url.hostname.replace(/\.$/, "");
    const loopback = host === "localhost" || host.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(host) ||
      host === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:/.test(host);
    if (loopback && process.env.NODE_ENV === "production") {
      if (deploymentHost) return "https://" + deploymentHost;
      if (process.env.VERCEL === "1" || process.env.CAMPUSBITE_ALLOW_LOCAL_HTTP !== "1") return null;
    }
    return url.protocol === "https:" || (loopback && url.protocol === "http:") ? url.origin : null;
  } catch {
    return null;
  }
}

export function authRedirect(path: string) {
  return new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
