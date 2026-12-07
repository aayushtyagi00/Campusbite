import "server-only";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { isAuthRetryableFetchError, type AuthError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { portalOrigin } from "./auth-redirect";
import { publicAuthConfigurationProblem, publicAuthProject } from "./deployment-config.mjs";
import { studentProfile } from "./student-profile";

export const studentCookie = "campusbite-student-auth";
export const isStudentSessionCookie = (name: string) => name === studentCookie || name.startsWith(studentCookie + ".");
export const studentReturnCookie = "campusbite-student-return";
export { liveCommerceMode as liveCommerce } from "./deployment-config.mjs";
const reportedAuthProblems = new Set<string>();

function reportPublicAuthProblem(problem: string) {
  if (reportedAuthProblems.has(problem)) return;
  reportedAuthProblems.add(problem);
  console.error("CampusBite public Auth configuration: " + problem);
}

export function reportPublicSignupError(error: AuthError) {
  if (error.status === 403 && error.message === "Staff registration is by invitation only.") {
    reportPublicAuthProblem("The public Auth project is running the staff-only Before User Created hook. Disable it on the public project. Keep the staff hook on a dedicated staff project only.");
  } else if (error.code === "signup_disabled") {
    reportPublicAuthProblem("Enable public signup in the Auth project used by students and vendor applicants.");
  }
}

export async function clearStudentCookies() {
  const jar = await cookies();
  for (const { name } of jar.getAll()) {
    if (isStudentSessionCookie(name) || name.startsWith(studentCookie + "-")) jar.delete(name);
  }
  jar.set(studentReturnCookie, "", { path: "/auth/student/callback", maxAge: 0 });
}

export function studentSettings() {
  const problem = publicAuthConfigurationProblem();
  if (problem) {
    reportPublicAuthProblem(problem);
    return null;
  }
  const project = publicAuthProject();
  return project ? { ...project, origin: portalOrigin("student") } : null;
}

export function createStudentClient(
  settings: NonNullable<ReturnType<typeof studentSettings>>,
  getAll: () => { name: string; value: string }[],
  setAll: (entries: { name: string; value: string; options: CookieOptions }[]) => void,
) {
  return createServerClient(settings.url, settings.key, {
    cookieOptions: { name: studentCookie, path: "/", httpOnly: true, sameSite: "lax", secure: !settings.origin?.startsWith("http:") },
    cookies: { getAll, setAll },
  });
}

export async function studentClient(write = false) {
  const settings = studentSettings();
  if (!settings) return null;
  const jar = await cookies();
  return createStudentClient(settings, () => jar.getAll(), entries => {
    if (write) for (const { name, value, options } of entries) jar.set(name, value, options);
  });
}

export async function studentIdentity(write = false, { throwOnUnavailable = false } = {}) {
  const client = await studentClient(write);
  if (!client) return null;
  const { data: { user }, error } = await client.auth.getUser();
  if (throwOnUnavailable && error && (isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500)) {
    throw new Error("Student identity provider is unavailable");
  }
  if (error || !user?.email || !user.email_confirmed_at || user.is_anonymous) return null;
  return { id: user.id, email: user.email, profile: studentProfile(user.user_metadata) };
}
