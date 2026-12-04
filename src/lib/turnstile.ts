import "server-only";
import { portalOrigin } from "./auth-redirect";
import { turnstileConfiguration } from "./deployment-config.mjs";

type PublicAction = "student-signup" | "public-review" | "vendor-applicant";
type Action = PublicAction | "student-recovery" | "student-sign-in";
let reportedConfigurationError = false;

export async function verifyChallenge(token: unknown, allowedOrigin: string | string[], action: Action) {
  const { secretKey } = turnstileConfiguration();
  if (!secretKey || typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body: new URLSearchParams({ secret: secretKey, response: token }),
      signal: AbortSignal.timeout(8000), cache: "no-store", redirect: "error",
    });
    if (!response.ok) return false;
    const result = await response.json();
    const origins = Array.isArray(allowedOrigin) ? allowedOrigin : [allowedOrigin];
    return result.success === true && result.action === action && origins.some(origin => result.hostname === new URL(origin).hostname);
  } catch { return false; }
}

export async function publicFormVerified(token: unknown, action: PublicAction) {
  const { siteKey, secretKey, verificationEnabled } = turnstileConfiguration();
  if (!verificationEnabled) return true;
  const student = portalOrigin("student");
  const staff = action === "vendor-applicant" ? portalOrigin("staff") : null;
  const origins = [student, staff].filter(origin => origin !== null);
  if (!origins.length || !siteKey || !secretKey) {
    if (!reportedConfigurationError) {
      console.error("CampusBite public forms require TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, and valid portal origins. Run npm run preflight.");
      reportedConfigurationError = true;
    }
    return null;
  }
  return verifyChallenge(token, origins, action);
}
