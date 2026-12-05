import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3108";

export default defineConfig({
  testDir: "./tests",
  workers: 1, // Integration fixtures share the same loopback Supabase port.
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    launchOptions: { executablePath: process.env.CAMPUSBITE_TEST_BROWSER || undefined },
  },
  webServer: [{
    command: "node tests/public-catalog-fixture.mjs",
    url: "http://127.0.0.1:3111",
    reuseExistingServer: false,
  }, {
    command: "node scripts/start.mjs --port 3108",
    env: { CAMPUSBITE_MODE: "preview", CAMPUSBITE_ALLOW_LOCAL_HTTP: "1", CAMPUSBITE_STAFF_ORIGIN: baseURL, CAMPUSBITE_REVIEW_DIR: ".data/playwright-reviews", SUPABASE_URL: "http://127.0.0.1:3111", SUPABASE_PUBLISHABLE_KEY: "test-key", SUPABASE_SECRET_KEY: "test-server-key", STUDENT_SUPABASE_URL: "", STUDENT_SUPABASE_PUBLISHABLE_KEY: "", TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  }, {
    command: "node --require ./tests/razorpay-fixture.cjs --require ./tests/applicant-challenge-fixture.cjs scripts/start.mjs --port 3109",
    url: "http://127.0.0.1:3109/auth/student/callback",
    env: {
      CAMPUSBITE_MODE: "live",
      RAZORPAY_TEST_KEY_ID: "rzp_test_Fixture",
      RAZORPAY_TEST_KEY_SECRET: "admin-payment-fixture",
      RAZORPAY_KEY_ID: "rzp_test_CommerceFixture",
      RAZORPAY_KEY_SECRET: "student-payment-fixture",
      RAZORPAY_WEBHOOK_SECRET: "payment-webhook-fixture",
      COMMERCE_JOB_SECRET: "worker-fixture",
      VAPID_PRIVATE_KEY: "preference-sync-fixture",
      TURNSTILE_SITE_KEY: "local-widget",
      TURNSTILE_SECRET_KEY: "local-widget-secret",
      CAMPUSBITE_STAFF_ORIGIN: "http://127.0.0.1:3109",
      CAMPUSBITE_ALLOW_LOCAL_HTTP: "1",
      VERCEL: "0",
      CAMPUSBITE_TRUSTED_PROXY_HEADER: "x-real-ip",
      CAMPUSBITE_STUDENT_ORIGIN: "",
      STUDENT_SUPABASE_URL: "",
      STUDENT_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_URL: "http://127.0.0.1:3110",
      SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      SUPABASE_SECRET_KEY: "test-server-key",
    },
    reuseExistingServer: false,
    timeout: 120_000,
  }],
});
