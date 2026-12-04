"use server";

import { allowAttempt, ownerSession } from "./staff/access";
import { staffService } from "./staff/supabase";

type State={message:string;factor?:string;secret?:string};

export async function beginAdminMfa():Promise<State> {
  const admin=await ownerSession(true);
  if (!admin) return {message:"Sign in with your administrator account."};
  if (admin.assured) return {message:"Your authenticator is verified for this session."};
  const mfa=admin.client.auth.mfa;
  const factors=await mfa.listFactors();
  if (factors.error) return {message:"Could not load your authenticator."};
  const existing=factors.data.totp[0];
  if (existing) return {message:"Enter the code from your authenticator.",factor:existing.id};
  const service=staffService();
  // Gate overlapping setup attempts across tabs and app instances.
  const ready = service && await allowAttempt(service, "admin-totp-enroll-start", admin.email, 1, 10);
  if (ready === false) return {message:"A setup was just requested. Use its key or try again in a few seconds."};
  if (!service || !ready || !await allowAttempt(service,"admin-totp-enroll",admin.email,5,900))
    return {message:"Authenticator setup is temporarily unavailable. Try again later."};

  // Supabase only returns the setup key at enrollment. Retain the latest pending
  // factor for 15 minutes and protect any other factor with recent activity.
  const now = Date.now();
  const pending = factors.data.all.filter(factor => factor.factor_type === "totp" && factor.status === "unverified")
    .map(factor => ({ id: factor.id, lastActivity: Math.max(Date.parse(factor.created_at), Date.parse(factor.last_challenged_at ?? "") || 0) }))
    .filter(factor => Number.isFinite(factor.lastActivity))
    .sort((first, second) => second.lastActivity - first.lastActivity || first.id.localeCompare(second.id));
  for (const [index, factor] of pending.entries()) {
    if (now - factor.lastActivity < (index === 0 ? 15 : 1) * 60_000) continue;
    const removed = await mfa.unenroll({ factorId: factor.id });
    if (removed.error && removed.error.status !== 404 && removed.error.code !== "mfa_factor_not_found")
      return {message:"Could not clear an unfinished authenticator setup. Try again."};
  }
  const enrolled=await mfa.enroll({factorType:"totp",issuer:"CampusBite"});
  if (enrolled.error?.status === 429) return {message:"The authenticator service is limiting requests. Wait a few minutes before trying again."};
  if (enrolled.error?.code === "too_many_enrolled_mfa_factors")
    return {message:"The authenticator limit was reached. Finish your latest setup, or wait a minute before trying again."};
  if (enrolled.error) return {message:"Could not start enrollment. Check that TOTP is enabled in Supabase."};
  return {message:"Add this setup key to your authenticator, then enter its six-digit code.",factor:enrolled.data.id,secret:enrolled.data.totp.secret};
}

export async function verifyAdminMfa(factor:string,code:string) {
  const admin=await ownerSession(true);
  if (!admin) return "Sign in with your administrator account.";
  if (typeof factor!=="string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(factor) ||
      typeof code!=="string" || !/^[0-9]{6}$/.test(code)) return "Enter a six-digit authenticator code.";
  const service=staffService();
  const allowed = service && await allowAttempt(service, "admin-totp-verify", admin.email, 8, 900);
  if (allowed === false)
    return "Too many attempts. Try again after the 15-minute window ends, using a fresh CampusBite code.";
  if (!allowed) return "The verification service is temporarily unavailable. Please try again later.";
  const result=await admin.client.auth.mfa.challengeAndVerify({factorId:factor,code});
  if (result.error?.status === 429) return "The authenticator service is limiting requests. Wait a few minutes before trying again.";
  if (result.error?.code === "mfa_verification_failed" || result.error?.code === "mfa_challenge_expired")
    return "Code not accepted. Check that your phone uses automatic date and time, then enter the next code from your CampusBite entry.";
  if (result.error) return "Could not complete verification. Refresh this page and try again.";
  return null;
}
