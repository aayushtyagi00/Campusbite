import { studentIdentity, studentSettings } from "@/lib/student-auth";

const headers = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" };

// /account/* goes through the existing session-refresh proxy. Only a verified
// student can receive the fields the settings form needs.
export async function GET() {
  if (!studentSettings()) return new Response(null, { status: 503, headers });
  try {
    const actor = await studentIdentity(false, { throwOnUnavailable: true });
    if (!actor) return new Response(null, { status: 204, headers });
    return Response.json({ email: actor.email, profile: actor.profile }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
