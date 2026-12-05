import { createECDH } from "node:crypto";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import { getVapidHeaders } from "web-push";
import { liveCommerceMode, portalOrigin, publicAuthConfigurationProblem, publicChallengesRequired, supabaseProjectUrl, turnstileConfiguration } from "../src/lib/deployment-config.mjs";
import { recoveryDeliveryCompatible } from "../src/lib/recovery-delivery-compatibility.mjs";
import { trustedRanges } from "../src/lib/trusted-proxy.mjs";

nextEnv.loadEnvConfig(process.cwd(), false);

const value = name => process.env[name]?.trim();
const onVercel = value("VERCEL") === "1";
if (process.argv.includes("--vercel-build") && !onVercel) process.exit(0);

const live = liveCommerceMode();
const challengesRequired = publicChallengesRequired();
const vapidKeys = ["NEXT_PUBLIC_VAPID_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"];
const problems = [];
if (vapidKeys.some(value)) {
  for (const key of vapidKeys.filter(key => !value(key))) {
    problems.push(`Set ${key} to enable Web Push, or leave all three VAPID settings blank to disable it.`);
  }
  if (!problems.length) {
    const [publicKey, privateKey, subject] = vapidKeys.map(key => process.env[key]);
    try {
      getVapidHeaders("https://example.invalid", subject, publicKey, privateKey, "aes128gcm");
      const key = createECDH("prime256v1");
      key.setPrivateKey(Buffer.from(privateKey, "base64url"));
      if (!key.getPublicKey().equals(Buffer.from(publicKey, "base64url"))) {
        problems.push("Set NEXT_PUBLIC_VAPID_KEY and VAPID_PRIVATE_KEY to the same Web Push key pair.");
      }
    } catch {
      problems.push("Set valid NEXT_PUBLIC_VAPID_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT values for Web Push.");
    }
  }
}

const originsEnv = { ...process.env, NODE_ENV: "production" };
const supabaseUrl = supabaseProjectUrl(value("SUPABASE_URL"), originsEnv);
if (value("SUPABASE_URL") && !supabaseUrl) {
  problems.push("Set SUPABASE_URL to a valid HTTPS project URL, or use loopback HTTP with CAMPUSBITE_ALLOW_LOCAL_HTTP=1 for local testing.");
}
const authProblem = publicAuthConfigurationProblem(originsEnv);
if (authProblem) problems.push(authProblem);
if ((challengesRequired || value("CAMPUSBITE_STAFF_ORIGIN")) && !portalOrigin("staff", originsEnv)) {
  problems.push("Set CAMPUSBITE_STAFF_ORIGIN to a valid HTTPS origin, or use loopback HTTP with CAMPUSBITE_ALLOW_LOCAL_HTTP=1 for a local production build.");
}
if (value("CAMPUSBITE_STUDENT_ORIGIN") && !portalOrigin("student", originsEnv)) {
  problems.push("Set CAMPUSBITE_STUDENT_ORIGIN to a valid HTTPS origin, or use the same local HTTP exception as the staff origin.");
}
const httpsOnly = value("CAMPUSBITE_HTTPS_ONLY");
if (httpsOnly && (httpsOnly !== "1" || portalOrigin("staff", originsEnv)?.startsWith("http:") ||
    portalOrigin("student", originsEnv)?.startsWith("http:"))) {
  problems.push("Set CAMPUSBITE_HTTPS_ONLY=1 only where the public site is always served over HTTPS.");
}

const { siteKey, secretKey, verificationEnabled } = turnstileConfiguration();
if (verificationEnabled) {
  if (!siteKey) problems.push("Set TURNSTILE_SITE_KEY for public form verification.");
  if (!secretKey) problems.push("Set TURNSTILE_SECRET_KEY for public form verification.");
  if (!portalOrigin("student", originsEnv)) problems.push("Set CAMPUSBITE_STUDENT_ORIGIN or CAMPUSBITE_STAFF_ORIGIN for Turnstile hostname verification.");
}

if (challengesRequired) {
  for (const key of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"]) {
    if (!value(key)) problems.push("Set " + key + ".");
  }
}

const jobSecret = value("COMMERCE_JOB_SECRET");
const checkoutConfigured = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"].every(value);
if (jobSecret || (live && checkoutConfigured)) {
  if (!jobSecret || !/^[A-Za-z0-9._~+/-]+=*$/.test(jobSecret))
    problems.push("Set COMMERCE_JOB_SECRET to a random bearer token for the commerce scheduler, such as a hex token.");
}

if (!onVercel) {
  const header = value("CAMPUSBITE_TRUSTED_PROXY_HEADER")?.toLowerCase();
  const cidrs = value("CAMPUSBITE_TRUSTED_PROXY_CIDRS");
  if (header && !["x-real-ip", "cf-connecting-ip", "x-forwarded-for"].includes(header))
    problems.push("Use x-real-ip, cf-connecting-ip, or x-forwarded-for for CAMPUSBITE_TRUSTED_PROXY_HEADER, or leave it blank without a trusted ingress.");
  if (cidrs && (header !== "x-forwarded-for" || !trustedRanges(cidrs)))
    problems.push("Set CAMPUSBITE_TRUSTED_PROXY_CIDRS to valid comma-separated IPv4/IPv6 CIDRs for x-forwarded-for, or leave it blank.");
}

if (!problems.length && challengesRequired && supabaseUrl) {
  let compatible = false;
  try {
    const db = createClient(supabaseUrl.href, value("SUPABASE_SECRET_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", redirect: "error" }) },
    });
    compatible = await recoveryDeliveryCompatible(db);
  } catch { /* Report only variable and migration names. */ }
  if (!compatible) {
    problems.push("Cannot verify student_finish_recovery_delivery(uuid, boolean). Check SUPABASE_URL and SUPABASE_SECRET_KEY for the commerce database and apply 202612040001_recovery_retry_throttle.sql after 202612010001_recovery_delivery.sql.");
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log("CampusBite deployment configuration passed.");
}
