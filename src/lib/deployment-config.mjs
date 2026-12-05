/** @param {NodeJS.ProcessEnv} env */
export function liveCommerceMode(env = process.env) {
  return env.CAMPUSBITE_MODE?.trim() === "live";
}

/** @param {NodeJS.ProcessEnv} env */
export function publicChallengesRequired(env = process.env) {
  return liveCommerceMode(env) ||
    (env.VERCEL === "1" && env.VERCEL_ENV === "production");
}

/** @param {NodeJS.ProcessEnv} env */
export function turnstileConfiguration(env = process.env) {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  return { siteKey, secretKey, verificationEnabled: publicChallengesRequired(env) || Boolean(siteKey || secretKey) };
}

export const hstsPolicy = "max-age=63072000; includeSubDomains";

/** @param {string} value */
function originUrl(value) {
  if (!/^https?:\/\//i.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url;
}

/** @param {string} hostname */
function loopbackHost(hostname) {
  const host = hostname.replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:/.test(host);
}

/** @param {"student" | "staff"} portal @param {NodeJS.ProcessEnv} env */
export function portalOrigin(portal, env = process.env) {
  const configuredHost = env.VERCEL_PROJECT_PRODUCTION_URL;
  const deploymentOrigin = env.VERCEL === "1" && env.VERCEL_ENV === "production" &&
    configuredHost && /^[a-z0-9.-]+\.vercel\.app$/i.test(configuredHost) ? "https://" + configuredHost : null;
  const shared = env.CAMPUSBITE_STAFF_ORIGIN?.trim();
  const value = portal === "student" ? env.CAMPUSBITE_STUDENT_ORIGIN?.trim() || shared : shared;
  if (!value) return deploymentOrigin;
  const url = originUrl(value);
  if (!url) return null;
  const loopback = loopbackHost(url.hostname);
  if (loopback && env.NODE_ENV === "production") {
    if (deploymentOrigin) return deploymentOrigin;
    if (env.VERCEL === "1" || env.CAMPUSBITE_ALLOW_LOCAL_HTTP !== "1") return null;
  }
  return url.protocol === "https:" || (loopback && url.protocol === "http:") ? url.origin : null;
}

/** @param {string | undefined} value @param {NodeJS.ProcessEnv} env */
export function supabaseProjectUrl(value, env = process.env) {
  const configured = value?.trim();
  if (!configured || !/^https?:\/\//i.test(configured)) return null;
  const url = URL.parse(configured);
  if (!url || url.username || url.password || url.search || url.hash) return null;
  if (url.protocol === "https:") return url;
  const localHttp = env.VERCEL !== "1" && (env.NODE_ENV !== "production" || env.CAMPUSBITE_ALLOW_LOCAL_HTTP === "1");
  return localHttp && loopbackHost(url.hostname) ? url : null;
}

/** @param {NodeJS.ProcessEnv} env */
export function publicAuthConfigurationProblem(env = process.env) {
  const url = env.STUDENT_SUPABASE_URL?.trim();
  const key = env.STUDENT_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url && !key) return null;
  if (!url || !key) return "Set both STUDENT_SUPABASE_URL and STUDENT_SUPABASE_PUBLISHABLE_KEY for separate Auth, or leave both blank for shared Auth.";
  const project = supabaseProjectUrl(url, env);
  if (!project)
    return "Set STUDENT_SUPABASE_URL to a valid HTTPS project URL, or use a loopback Auth project for local testing.";
  const staff = supabaseProjectUrl(env.SUPABASE_URL, env);
  if (project.origin === staff?.origin) return "For shared Auth, leave both STUDENT_SUPABASE overrides blank.";
  return null;
}

/** @param {NodeJS.ProcessEnv} env */
export function publicAuthProject(env = process.env) {
  const studentUrl = env.STUDENT_SUPABASE_URL?.trim();
  const studentKey = env.STUDENT_SUPABASE_PUBLISHABLE_KEY?.trim();
  const separate = Boolean(studentUrl || studentKey);
  const url = separate ? studentUrl : env.SUPABASE_URL?.trim();
  const key = separate ? studentKey : env.SUPABASE_PUBLISHABLE_KEY?.trim();
  return url && key && supabaseProjectUrl(url, env) ? { url, key } : null;
}
