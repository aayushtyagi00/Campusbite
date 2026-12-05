import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { generateVAPIDKeys } from "web-push";
import { publicAuthConfigurationProblem, publicAuthProject, supabaseProjectUrl } from "../src/lib/deployment-config.mjs";

const production = { NODE_ENV: "production" };
const loopback = { ...production, CAMPUSBITE_ALLOW_LOCAL_HTTP: "1" };

test("Supabase projects use HTTPS or an explicitly enabled production loopback", () => {
  const local = "http://127.0.0.1:54321";
  assert.equal(supabaseProjectUrl(local, production), null);
  assert.equal(supabaseProjectUrl(local, loopback)?.origin, local);
  assert.equal(supabaseProjectUrl(local, { NODE_ENV: "development" })?.origin, local);
  assert.equal(supabaseProjectUrl(local, { ...loopback, VERCEL: "1" }), null);
  assert.equal(supabaseProjectUrl("http://[::1]:54321", loopback)?.hostname, "[::1]");
  assert.equal(supabaseProjectUrl("https://project.example.test/supabase/", production)?.pathname, "/supabase/");
  for (const invalid of ["http://project.example.test", "https://user@example.test", "https://example.test?a=b", "not a URL"]) {
    assert.equal(supabaseProjectUrl(invalid, loopback), null);
  }
});

test("shared and separate public Auth reject insecure remote projects", () => {
  const env = { ...production, SUPABASE_URL: "http://project.example.test", SUPABASE_PUBLISHABLE_KEY: "fixture" };
  assert.equal(publicAuthProject(env), null);
  env.SUPABASE_URL = "https://project.example.test";
  assert.deepEqual(publicAuthProject(env), { url: env.SUPABASE_URL, key: "fixture" });
  env.STUDENT_SUPABASE_PUBLISHABLE_KEY = "student-fixture";
  env.STUDENT_SUPABASE_URL = "http://students.example.test";
  assert.match(publicAuthConfigurationProblem(env), /valid HTTPS/);
  assert.equal(publicAuthProject(env), null);
  env.STUDENT_SUPABASE_URL = "https://students.example.test";
  assert.equal(publicAuthConfigurationProblem(env), null);
  assert.deepEqual(publicAuthProject(env), { url: env.STUDENT_SUPABASE_URL, key: "student-fixture" });
});

const preflightScript = fileURLToPath(new URL("../scripts/check-deployment.mjs", import.meta.url));

function preflight(overrides) {
  const cwd = mkdtempSync(join(tmpdir(), "campusbite-preflight-"));
  try {
    return spawnSync(process.execPath, [preflightScript], {
      cwd, encoding: "utf8", env: { SystemRoot: process.env.SystemRoot, CAMPUSBITE_MODE: "preview", ...overrides },
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("deployment preflight rejects insecure database transport and accepts a local fixture", () => {
  const remote = preflight({ SUPABASE_URL: "http://project.example.test", CAMPUSBITE_ALLOW_LOCAL_HTTP: "1" });
  assert.equal(remote.status, 1, remote.stderr);
  assert.match(remote.stderr, /Set SUPABASE_URL to a valid HTTPS/);
  const local = preflight({ SUPABASE_URL: "http://127.0.0.1:54321", CAMPUSBITE_ALLOW_LOCAL_HTTP: "1" });
  assert.equal(local.status, 0, local.stderr);
});

test("deployment preflight verifies VAPID material without printing key values", () => {
  const pair = generateVAPIDKeys();
  const env = { NEXT_PUBLIC_VAPID_KEY: pair.publicKey, VAPID_PRIVATE_KEY: pair.privateKey, VAPID_SUBJECT: "mailto:push@example.test" };
  assert.equal(preflight({}).status, 0);
  assert.equal(preflight(env).status, 0);
  const mismatched = preflight({ ...env, VAPID_PRIVATE_KEY: generateVAPIDKeys().privateKey });
  assert.equal(mismatched.status, 1, mismatched.stderr);
  assert.match(mismatched.stderr, /same Web Push key pair/);
  const invalid = "invalid-fixture-private-key";
  const rejected = preflight({ ...env, VAPID_PRIVATE_KEY: invalid });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /VAPID_PRIVATE_KEY/);
  assert.ok(!rejected.stderr.includes(invalid));
});
