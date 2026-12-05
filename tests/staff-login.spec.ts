import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3109" });

function fixtureToken(user: string, session: string, aal: string) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({
    sub: user, session_id: session, aud: "authenticated", role: "authenticated", aal,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  return [header, body, createHmac("sha256", "local-provider-fixture").update(header + "." + body).digest("base64url")].join(".");
}

test("admin sign-in verifies the Google mailbox and requires the authenticator before loading admin data", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const userId = randomUUID(), sessionId = randomUUID();
  const staleFactor = randomUUID(), activeFactor = randomUUID();
  const redundantFactors = Array.from({ length: 8 }, () => randomUUID());
  let factorId = randomUUID(), starts = 0, verificationRequests = 0;
  const pendingFactor = (id: string, age: number) =>
    ({ id, status: "unverified", factor_type: "totp", created_at: new Date(Date.now() - age).toISOString() });
  const user = { id: userId, email: "tyagiaayush3030@gmail.com", email_confirmed_at: new Date().toISOString(),
    factors: [pendingFactor(staleFactor, 1_800_000), pendingFactor(activeFactor, 0),
      ...redundantFactors.map(id => pendingFactor(id, 120_000))] };
  const first = fixtureToken(userId, sessionId, "aal1"), second = fixtureToken(userId, sessionId, "aal2");
  const session = (access_token: string) => ({ access_token, user, token_type: "bearer", refresh_token: "fixture-refresh", expires_in: 3600 });
  let googleToken = "google-other-fixture", registered = false, verified = false, adminReads = 0;
  let allowVerification = false;
  let finishVerification!: () => void;
  const verificationGate = new Promise<void>(resolve => { finishVerification = resolve; });
  const fixture = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    res.setHeader("Content-Type", "application/json");
    if (path === "/auth/v1/token" && req.method === "POST" && body.code_verifier)
      return res.end(JSON.stringify({ ...session(first), provider_token: googleToken }));
    if (path === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (path === "/auth/v1/logout") return res.writeHead(204).end();
    if (path === "/rest/v1/rpc/end_staff_session") { registered = false; return res.writeHead(204).end(); }
    if (path === "/rest/v1/rpc/register_admin_session") {
      registered = body.login_session === sessionId && body.login_user === userId && body.google_subject === "owner-sub";
      return res.end(JSON.stringify(registered));
    }
    if (path === "/rest/v1/rpc/campusbite_owner_state") return res.end(JSON.stringify(
      registered ? (verified && req.headers.authorization === "Bearer " + second ? "granted" : "challenge") : "denied"));
    if (path === "/rest/v1/rpc/campusbite_consume_attempt")
      return res.end(JSON.stringify(body.p_bucket !== "admin-totp-verify" || allowVerification));
    if (path.startsWith("/auth/v1/factors/") && req.method === "DELETE") {
      const id = path.split("/").at(-1);
      const factor = user.factors.find(item => item.id === id);
      if (factor?.status === "verified") return res.writeHead(403).end("{}");
      user.factors = user.factors.filter(item => item.id !== id);
      return res.end(JSON.stringify({ id }));
    }
    if (path === "/auth/v1/factors" && req.method === "POST" && registered) {
      if (user.factors.length >= 10) return res.writeHead(422).end('{"code":"too_many_enrolled_mfa_factors"}');
      factorId = randomUUID();
      starts++;
      user.factors.push(pendingFactor(factorId, 0));
      return res.end(JSON.stringify({ id: factorId, type: "totp", totp: { secret: "FIXTURESETUPKEY", qr_code: "fixture" } }));
    }
    if (path === "/auth/v1/factors/" + factorId + "/challenge") return res.end('{"id":"fixture-challenge","type":"totp"}');
    if (path === "/auth/v1/factors/" + factorId + "/verify" && body.code === "000000") {
      res.setHeader("x-supabase-api-version", "2024-01-01");
      return res.writeHead(422).end(JSON.stringify({ code: "mfa_verification_failed", msg: "Invalid TOTP code" }));
    }
    if (path === "/auth/v1/factors/" + factorId + "/verify" && body.code === "111111") return res.writeHead(429).end("{}");
    if (path === "/auth/v1/factors/" + factorId + "/verify" && body.challenge_id === "fixture-challenge" && body.code === "123456") {
      verificationRequests++;
      await verificationGate;
      verified = true;
      user.factors.find(factor => factor.id === factorId)!.status = "verified";
      return res.end(JSON.stringify(session(second)));
    }
    if (path === "/rest/v1/vendor_shops" || path === "/rest/v1/vendor_applications") {
      adminReads++;
      res.setHeader("Content-Range", "0-0/1");
      return res.end("[]");
    }
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    await page.route("http://127.0.0.1:3110/auth/v1/authorize**", route => route.fulfill({ body: "Local Google provider" }));
    async function googleLogin() {
      await page.goto("/admin/sign-in");
      await page.getByRole("button", { name: "Continue with Google" }).click();
      await page.waitForURL("http://127.0.0.1:3110/auth/v1/authorize**");
      await page.goto("http://127.0.0.1:3109/auth/staff/callback?code=local-fixture");
    }
    await googleLogin();
    await expect(page).toHaveURL(/\/admin\/sign-in\?error=google$/);
    expect(registered).toBe(false);
    expect((await context.cookies()).find(cookie => cookie.name === "campusbite-staff")).toBeUndefined();
    googleToken = "google-owner-fixture";
    await googleLogin();
    await expect(page.getByRole("heading", { name: "Administrator verification" })).toBeVisible();
    const navigation = page.getByRole("navigation", { name: "Admin navigation" });
    await expect(navigation.getByRole("link", { name: "Authenticator" })).toHaveAttribute("aria-current", "page");
    await expect(navigation.getByRole("link", { name: "Current Vendors" })).toBeDisabled();
    expect(registered).toBe(true);
    await page.goto("/admin/access");
    await expect(page).toHaveURL(/\/admin\/security$/);
    expect(adminReads).toBe(0);
    await page.getByRole("button", { name: "Use authenticator app" }).click();
    await expect(page.getByText("FIXTURESETUPKEY")).toBeVisible();
    expect(user.factors.map(factor => factor.id)).toEqual([activeFactor, factorId]);
    // Abandon the first setup and start again without deleting a fresh factor.
    const abandonedFactor = factorId;
    await page.reload();
    await page.getByRole("button", { name: "Use authenticator app" }).click();
    await expect(page.getByText("FIXTURESETUPKEY")).toBeVisible();
    expect(user.factors.map(factor => factor.id)).toEqual([activeFactor, abandonedFactor, factorId]);
    await page.getByLabel("Authenticator code").fill("000000");
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByRole("status")).toContainText("15-minute window");
    allowVerification = true;
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByRole("status")).toContainText("Code not accepted");
    await page.getByLabel("Authenticator code").fill("111111");
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page.getByRole("status")).toContainText("Wait a few minutes");
    await expect(page).toHaveURL(/\/admin\/security$/);
    await page.getByLabel("Authenticator code").fill("123456");
    await page.getByLabel("Authenticator code").evaluate(input => {
      const form = (input as HTMLInputElement).form!;
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(page.getByRole("button", { name: "Verifying code…" })).toBeDisabled();
    finishVerification();
    await expect(page.getByRole("heading", { name: "CampusBite Admin" })).toBeVisible();
    expect(verificationRequests).toBe(1);
    expect(adminReads).toBeGreaterThan(0);
    await navigation.getByRole("link", { name: "Authenticator" }).click();
    await expect(page.getByText("Your authenticator is verified for this session.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use authenticator app" })).toHaveCount(0);
    await expect(navigation.getByRole("link", { name: "Current Vendors" })).toHaveAttribute("href", "/admin/vendors");
    await expect(navigation.getByRole("link", { name: "Authenticator" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/admin\/sign-in$/);
    expect(registered).toBe(false);
    await page.goto("/admin/access");
    await expect(page).toHaveURL(/\/admin\/sign-in$/);
    await googleLogin();
    await page.getByRole("button", { name: "Use authenticator app" }).click();
    await expect(page.getByText("Enter the code from your authenticator.")).toBeVisible();
    await expect(page.getByText("FIXTURESETUPKEY")).toHaveCount(0);
    expect(starts).toBe(2);
    await page.getByLabel("Authenticator code").fill("123456");
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "CampusBite Admin" })).toBeVisible();
  } finally {
    finishVerification();
    fixture.closeAllConnections();
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});

test("a vendor confirms their mailbox, sets a password, and signs in to the assigned shop", async ({ page, context }) => {
  const id = randomUUID(), shop = randomUUID(), setupId = randomUUID(), loginId = randomUUID();
  const email = "vendor@example.test", password = "Local-test-password-32";
  const user = { id, email, email_confirmed_at: new Date().toISOString() };
  const token = (login: string) => ({ access_token: fixtureToken(id, login, "aal1"), user,
    token_type: "bearer", refresh_token: "fixture-refresh", expires_in: 3600 });
  let requested = false, saved = false, confirmed = false, registered = false;
  const fixture = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    res.setHeader("Content-Type", "application/json");
    switch (url.pathname) {
      case "/rest/v1/rpc/campusbite_consume_attempt": return res.end("true");
      case "/rest/v1/vendor_access": return res.end(JSON.stringify([{ shop_id: shop, email, role: "staff", created_at: user.email_confirmed_at }]));
      case "/auth/v1/user":
        if (req.method === "PUT") saved = body.password === password;
        return res.end(JSON.stringify(user));
      case "/auth/v1/otp": requested = body.email === email; return res.end("{}");
      case "/auth/v1/verify":
        if (requested && body.email === email && body.token === "123456") return res.end(JSON.stringify(token(setupId)));
        break;
      case "/auth/v1/logout": return res.writeHead(204).end();
      case "/auth/v1/token":
        if (body.email === email && body.password === password) return res.end(JSON.stringify(token(loginId)));
        break;
      case "/rest/v1/rpc/confirm_vendor_password_setup":
        confirmed = saved && body.login_session === setupId && body.login_user === id && body.login_email === email;
        return res.end(JSON.stringify(confirmed));
      case "/rest/v1/rpc/register_vendor_session":
        registered = confirmed && body.login_session === loginId && body.login_user === id && body.login_email === email;
        return res.end(JSON.stringify(registered));
      case "/rest/v1/rpc/campusbite_vendor_session": return res.end(JSON.stringify(registered));
      case "/rest/v1/vendor_shops": return res.end(JSON.stringify([{ id: shop, name: "Fixture kitchen" }]));
      case "/rest/v1/rpc/vendor_order_feed": return res.end("[]");
    }
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve,reject) => fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    await page.goto("/vendor/sign-in");
    const signIn = async () => {
      await page.getByLabel("Email address", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    };
    await signIn();
    await expect(page.getByText(/Could not sign in/)).toBeVisible();
    expect(registered).toBe(false);
    await page.getByText("Set or reset your password").click();
    await page.getByLabel("Approved email address").fill(email);
    await page.getByRole("button", { name: "Send password setup code" }).click();
    await page.getByLabel("Password setup code").fill("123456");
    await page.getByLabel("New password", { exact: true }).fill(password);
    await page.getByLabel("Confirm new password").fill(password);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText(/Password saved/)).toBeVisible();
    expect(confirmed).toBe(true);
    expect((await context.cookies()).some(cookie => cookie.name === "campusbite-staff")).toBe(false);
    await signIn();
    await expect(page.getByRole("heading", { name: "Order board" })).toBeVisible();
    expect(registered).toBe(true);
    await page.goto("/admin/access");
    await expect(page).toHaveURL(/\/admin\/sign-in$/);
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});

test("admin review waits for existing shop choices before allowing approval", async ({ page, context }) => {
  const user = { id: "00000000-0000-4000-8000-000000000310", email: "admin@example.test", email_confirmed_at: "2026-01-01T00:00:00Z" };
  const application = { id: "00000000-0000-4000-8000-000000000311", shop_name: "Existing applicant", email: "vendor@example.test",
    status: "under_review", documents: [], revision: 2 };
  const shop = { id: "00000000-0000-4000-8000-000000000312", name: "Existing kitchen" };
  let shopsUnavailable = true;
  let reviewedShop: string | undefined;
  const fixture = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://127.0.0.1").pathname;
    response.setHeader("Content-Type", "application/json");
    switch (path) {
      case "/auth/v1/user": return response.end(JSON.stringify(user));
      case "/rest/v1/rpc/campusbite_owner_state": return response.end('"granted"');
      case "/rest/v1/vendor_applications": return response.end(JSON.stringify([application]));
      case "/rest/v1/vendor_shops":
        if (shopsUnavailable) return response.writeHead(500).end('{"message":"Temporarily unavailable"}');
        return response.end(JSON.stringify([shop]));
      case "/rest/v1/rpc/review_vendor_application": {
        let raw = "";
        for await (const chunk of request) raw += chunk;
        const decision = JSON.parse(raw);
        if (decision.decision === "approved" && decision.application_id === application.id) reviewedShop = decision.existing_shop;
        return response.end("null");
      }
      default: return response.end("[]");
    }
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const session = { access_token: "fixture-admin-review", refresh_token: "fixture-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    await context.addCookies([{ name: "campusbite-staff", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      url: "http://127.0.0.1:3109" }]);
    await page.goto("/admin/applications/" + application.id);
    await expect(page.getByText("Existing shops could not be loaded.")).toBeVisible();
    const save = page.getByRole("button", { name: "Save decision" });
    await expect(save).toHaveCount(0);
    shopsUnavailable = false;
    await page.getByRole("button", { name: "Retry loading shops" }).click();
    await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("approved");
    await page.getByRole("combobox", { name: "Shop to grant on approval" }).selectOption(shop.id);
    await save.click();
    await expect(page.getByText("Review saved.")).toBeVisible();
    expect(reviewedShop).toBe(shop.id);
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});
