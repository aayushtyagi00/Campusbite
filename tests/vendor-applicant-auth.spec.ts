import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3109" });

test("applicant email requests and resends verify Turnstile before Auth", async ({ page }) => {
  const email = "applicant@example.test";
  const otherEmail = "other-applicant@example.test";
  const user = { id: "00000000-0000-4000-8000-000000000085", email: otherEmail, email_confirmed_at: "2026-11-19T00:00:00Z" };
  const deliveries: { email: string; create_user: boolean; apiKey: string | undefined }[] = [];
  const quotas: { p_bucket: string; p_key_hash: string; p_limit: number }[] = [];
  const firstApplicantHash = createHmac("sha256", "test-server-key").update(email).digest("hex");
  let codeChecks = 0;
  let throttleFirstApplicant = false;
  const fixture = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    const path = new URL(request.url!, "http://127.0.0.1").pathname;
    if (path === "/rest/v1/rpc/campusbite_consume_attempt" || path === "/auth/v1/otp" || path === "/auth/v1/verify") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      if (path === "/rest/v1/rpc/campusbite_consume_attempt") {
        quotas.push(body);
        const rejected = throttleFirstApplicant && body.p_bucket === "applicant-email" && body.p_key_hash === firstApplicantHash;
        return response.end(JSON.stringify(!rejected));
      }
      if (path === "/auth/v1/otp") {
        deliveries.push({ email: body.email, create_user: body.create_user, apiKey: request.headers.apikey?.toString() });
        return response.end("{}");
      }
      codeChecks++;
      if (body.email !== otherEmail || body.token !== "123456") return response.writeHead(400).end("{}");
      return response.end(JSON.stringify({ user, access_token: "applicant-fixture-token", refresh_token: "applicant-fixture-refresh",
        token_type: "bearer", expires_in: 3600 }));
    }
    if (path === "/auth/v1/user") return response.end(JSON.stringify(user));
    return response.end("[]");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    await page.route("https://challenges.cloudflare.com/turnstile/**", route => route.fulfill({
      contentType: "application/javascript", body: `window.turnstile = {
        render(element, options) {
          const field = document.createElement("input");
          field.name = "cf-turnstile-response";
          field.setAttribute("aria-label", "Fixture verification");
          if (options.action === "vendor-applicant") element.append(field);
          return "widget";
        },
        remove() {}
      }`,
    }));
    await page.setExtraHTTPHeaders({ "x-real-ip": "192.0.2.5" });
    await page.goto("/vendor");
    await page.getByLabel("Contact email").fill(email);
    const send = page.getByRole("button", { name: "Email me a code" });
    const verification = page.getByLabel("Fixture verification");
    for (const token of ["", "review-fixture", "applicant-wrong-host-fixture"]) {
      await verification.fill(token);
      await send.click();
      await expect(page.getByText("Complete the verification and try requesting a code again.")).toBeVisible();
      await expect(verification).toHaveValue("");
      expect(deliveries).toHaveLength(0);
      expect(quotas).toHaveLength(0);
    }
    await verification.fill("applicant-fixture");
    await send.click();
    await expect(page.getByLabel("Email code")).toBeVisible();
    expect(deliveries).toEqual([{ email, create_user: true, apiKey: "test-publishable-key" }]);
    expect(quotas[0]).toMatchObject({ p_bucket: "applicant-email-network", p_limit: 60 });
    await page.setExtraHTTPHeaders({});
    await page.getByRole("button", { name: "Change email or request another code" }).click();
    await expect(verification).toHaveValue("");
    await send.click();
    await expect(page.getByText("Complete the verification and try requesting a code again.")).toBeVisible();
    expect(deliveries).toHaveLength(1);
    throttleFirstApplicant = true;
    quotas.length = 0;
    await verification.fill("applicant-fixture");
    await send.click();
    await expect(page.getByText("Please wait before requesting another email.")).toBeVisible();
    expect(deliveries).toHaveLength(1);
    expect(quotas.map(quota => quota.p_bucket)).toEqual(["applicant-email"]);
    await page.getByLabel("Contact email").fill(otherEmail);
    await verification.fill("applicant-fixture");
    await send.click();
    await expect(page.getByLabel("Email code")).toBeVisible();
    expect(deliveries).toHaveLength(2);
    expect(deliveries[1].email).toBe(otherEmail);
    expect(quotas.at(-1)).toMatchObject({ p_bucket: "applicant-email-network", p_limit: 600 });
    await expect(verification).toHaveCount(0);
    await page.getByLabel("Email code").fill("123456");
    await page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(page).toHaveURL(/\/vendor\/onboarding$/);
    expect(codeChecks).toBe(1);
  } finally { await new Promise<void>(resolve => fixture.close(() => resolve())); }
});
