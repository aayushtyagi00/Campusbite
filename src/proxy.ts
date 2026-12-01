import { createServerClient } from "@supabase/ssr";
import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import type { StaffDatabase } from "@/lib/staff/database";
import { isStaffCookie, staffSettings } from "@/lib/staff/supabase";
import { createStudentClient, studentCookie, studentSettings } from "@/lib/student-auth";
import { contentSecurityPolicy } from "@/lib/security-headers";

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const section = path.split("/")[1];
  const isPage = section !== "api" && section !== "auth" && !path.includes(".");
  const policy = isPage ? contentSecurityPolicy(randomBytes(16).toString("base64")) : null;
  const continueRequest = () => {
    const headers = new Headers(request.headers);
    if (policy) headers.set("Content-Security-Policy", policy);
    const response = NextResponse.next({ request: { headers } });
    if (policy) response.headers.set("Content-Security-Policy", policy);
    if (request.nextUrl.protocol === "https:" || process.env.VERCEL === "1") {
      response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    }
    return response;
  };
  let response = continueRequest();
  const applicantPage = path === "/vendor" || (path.startsWith("/vendor/onboarding") &&
    (path !== "/vendor/onboarding" || !request.nextUrl.searchParams.get("shop")));
  if (applicantPage || ["orders", "checkout", "account", "sign-in", "recovery"].includes(section)) {
    const settings = studentSettings();
    if (settings && request.method === "GET" && request.cookies.getAll().some(({ name }) => name === studentCookie || name.startsWith(studentCookie + "."))) {
      const client = createStudentClient(settings, () => request.cookies.getAll(), entries => {
        for (const { name, value } of entries) request.cookies.set(name, value);
        response = continueRequest();
        for (const { name, value, options } of entries) response.cookies.set(name, value, options);
      });
      // Refresh expiring cookies here. Protected pages and actions independently verify identity.
      await client.auth.getSession();
    }
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (section !== "admin" && section !== "vendor") return response;
  const settings = staffSettings();
  const hasSession = request.cookies.getAll().some(({ name }) => isStaffCookie(name));
  if (settings && hasSession && (request.method === "GET" || request.method === "HEAD")) {
    const client = createServerClient<StaffDatabase>(settings.url, settings.key, {
      cookieOptions: settings.cookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(entries) {
          for (const { name, value } of entries) request.cookies.set(name, value);
          response = continueRequest();
          for (const { name, value, options } of entries) response.cookies.set(name, value, options);
        },
      },
    });
    await client.auth.getSession();
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
