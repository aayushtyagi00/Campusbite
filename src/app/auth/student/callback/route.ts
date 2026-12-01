import { cookies } from "next/headers";
import { authRedirect } from "@/lib/auth-redirect";
import { studentClient, studentReturnCookie } from "@/lib/student-auth";

export async function GET(request: Request) {
  const jar = await cookies();
  const query = new URL(request.url).searchParams;
  const destination = jar.get(studentReturnCookie)?.value ?? query.get("next");
  jar.set(studentReturnCookie, "", { path: "/auth/student/callback", maxAge: 0 });
  const client = await studentClient(true);
  const confirmation = query.get("flow") === "confirm";
  const tokenHash = query.get("token_hash");
  const next = destination === "/checkout" ? "/checkout" : "/account";
  if (confirmation && tokenHash) {
    if (client && /^[a-zA-Z0-9_-]{32,256}$/.test(tokenHash)) {
      const { data, error } = await client.auth.verifyOtp({ type: "email", token_hash: tokenHash });
      if (!error && data.session) return authRedirect(next);
    }
    return authRedirect("/sign-in?error=confirm");
  }
  const code = query.get("code");
  if (client && code) {
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (!error && data.session) return authRedirect(next);
  }
  return authRedirect(confirmation ? "/sign-in?error=confirm" : "/sign-in?error=google");
}
