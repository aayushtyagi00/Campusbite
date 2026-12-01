import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);

const value = name => process.env[name]?.trim();
const onVercel = value("VERCEL") === "1";
const vercelProduction = onVercel && value("VERCEL_ENV") === "production";
if (process.argv.includes("--vercel-build") && !vercelProduction) process.exit(0);

const problems = [];
const studentUrl = value("STUDENT_SUPABASE_URL");
const studentKey = value("STUDENT_SUPABASE_PUBLISHABLE_KEY");
const staffUrl = value("SUPABASE_URL");
if (Boolean(studentUrl) !== Boolean(studentKey)) {
  problems.push("Set both STUDENT_SUPABASE_URL and STUDENT_SUPABASE_PUBLISHABLE_KEY for separate Auth, or leave both blank for shared Auth.");
}
if (studentUrl && !/^https:\/\//i.test(studentUrl)) problems.push("Use an HTTPS STUDENT_SUPABASE_URL for deployment.");
if (URL.canParse(studentUrl ?? "") && URL.canParse(staffUrl ?? "") && new URL(studentUrl).origin === new URL(staffUrl).origin) {
  problems.push("For shared Auth, leave both STUDENT_SUPABASE overrides blank.");
}

if (value("CAMPUSBITE_MODE") === "live" || vercelProduction) {
  for (const key of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]) {
    if (!value(key)) problems.push("Set " + key + ".");
  }
  if (!onVercel && value("CAMPUSBITE_ALLOW_LOCAL_HTTP") !== "1" &&
      !["x-real-ip", "cf-connecting-ip", "x-forwarded-for"].includes(value("CAMPUSBITE_TRUSTED_PROXY_HEADER")?.toLowerCase())) {
    problems.push("Set CAMPUSBITE_TRUSTED_PROXY_HEADER to an address header set by your trusted ingress.");
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log("CampusBite deployment configuration passed.");
}
