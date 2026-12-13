import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3109" });

test("student sign-in can be retried after an interrupted request", async ({ page }) => {
  let interrupted = false;
  await page.route("**/sign-in", async route => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      interrupted = true;
      await route.abort();
    } else await route.continue();
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email", { exact: true }).fill("student@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await signIn.click();
  await expect(page.getByText("Could not complete the account request. Please try again.")).toBeVisible();
  await expect(signIn).toBeEnabled();
  expect(interrupted).toBe(true);
});

test("public requests have browser protections and bounded bodies", async ({ request }) => {
  const page = await request.get("/auth/student/callback", { maxRedirects: 0 });
  expect(page.status()).toBe(303);
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
  expect(page.headers()["content-security-policy"]).toContain("default-src 'none'");
  const home = await request.get("http://127.0.0.1:3108/");
  const policy = home.headers()["content-security-policy"];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("form-action 'self'");
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce).toBeTruthy();
  expect(await home.text()).toContain(`nonce="${nonce}"`);
  expect((await request.get("http://127.0.0.1:3108/")).headers()["content-security-policy"]).not.toBe(policy);
  const offline = await request.get("/offline.html", { headers: { "x-forwarded-proto": "https" } });
  expect(offline.status()).toBe(200);
  expect(offline.headers()["content-security-policy"]).toContain("style-src 'sha256-");
  expect(offline.headers()["content-security-policy"]).not.toContain("'unsafe-inline'");
  expect(offline.headers()["strict-transport-security"]).toBeUndefined();
  expect(home.headers()["strict-transport-security"]).toBeUndefined();
  const dotted = await request.get("http://127.0.0.1:3108/stalls/unknown.stall");
  expect(dotted.status()).toBe(404);
  expect(dotted.headers()["content-security-policy"]).toContain("'nonce-");
  expect((await request.fetch("/", { method: "TRACE" })).status()).toBe(405);
  for (const path of ["/api/reviews", "/api/pickup-availability"]) {
    const response = await request.post(path, { data: { comment: "a".repeat(8192) } });
    expect(response.status()).toBe(413);
    expect(response.headersArray().filter(header => header.name.toLowerCase() === "content-security-policy")).toEqual([
      expect.objectContaining({ value: expect.stringContaining("default-src 'none'") }),
    ]);
  }
});

test("reviews verify the challenge before charging the client and site quotas", async ({ request }) => {
  const review = { name: "Visitor", rating: 4, comment: "Good pickup." };
  let granted = true;
  let writes = 0;
  const calls: { p_bucket: string; p_key_hash: string }[] = [];
  const headers = { "x-real-ip": "192.0.2.1" };
  const fixture = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    res.setHeader("content-type", "application/json");
    if (path.endsWith("/rpc/campusbite_consume_attempt")) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      calls.push(JSON.parse(raw));
      return res.end(JSON.stringify(granted));
    }
    if (path.endsWith("/campus_reviews") && req.method === "POST") {
      writes++;
      return res.end(JSON.stringify({ ...review, id: "fixture", createdAt: new Date().toISOString() }));
    }
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    for (const challenge of [undefined, "signup-fixture", "other-host-fixture"]) {
      expect((await request.post("/api/reviews", { headers, data: { ...review, challenge } })).status()).toBe(403);
    }
    expect(writes).toBe(0);
    expect(calls).toHaveLength(0);
    const data = { ...review, challenge: "review-fixture" };
    expect((await request.post("/api/reviews", { headers, data })).status()).toBe(201);
    expect((await request.post("/api/reviews", { headers: { "x-real-ip": "192.0.2.2" }, data })).status()).toBe(201);
    expect((await request.post("/api/reviews", { data })).status()).toBe(201);
    expect(calls.map(c=>c.p_bucket)).toEqual(["public-reviews-network","public-reviews-total","public-reviews-network","public-reviews-total","public-reviews-total"]);
    expect(calls[0].p_key_hash).not.toBe(calls[2].p_key_hash);
    expect(calls[4].p_key_hash).toBe(calls[1].p_key_hash);
    granted = false;
    expect((await request.post("/api/reviews", { headers, data })).status()).toBe(429);
    expect((await request.post("/api/reviews", { data })).status()).toBe(429);
    expect(writes).toBe(3);
  } finally { await new Promise<void>(resolve => fixture.close(() => resolve())); }
});

test("signup passes form verification before requesting an email", async ({page}) => {
  let signups = 0;
  let signupRedirect: string | null = null;
  let releaseSignup!: () => void;
  const pendingSignup = new Promise<void>(resolve => { releaseSignup = resolve; });
  const quotas: string[] = [];
  const fixture = createServer(async (req,res) => {
    res.setHeader("content-type","application/json");
    const path = new URL(req.url!, "http://localhost").pathname;
    if (path.endsWith("/rpc/campusbite_consume_attempt")) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      quotas.push(JSON.parse(raw).p_bucket);
      return res.end("true");
    }
    if (path === "/auth/v1/signup") {
      signups++;
      signupRedirect = new URL(req.url!, "http://localhost").searchParams.get("redirect_to");
      await pendingSignup;
      return res.end(JSON.stringify({ id:"00000000-0000-4000-8000-000000000508", email:"new@example.test" }));
    }
    return res.end("[]");
  });
  await new Promise<void>((resolve,reject)=>fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    await page.route("https://challenges.cloudflare.com/turnstile/**", route=>route.fulfill({
      contentType:"application/javascript", body:`window.turnstile = {
        render(element, options) {
          const field = document.createElement("input");
          field.name = "cf-turnstile-response";
          field.setAttribute("aria-label", "Fixture verification");
          element.append(field);
          return "widget";
        },
        remove() {}
      }`,
    }));
    await page.setExtraHTTPHeaders({ "x-real-ip": "192.0.2.3" });
    await page.goto("/sign-in");
    await page.getByRole("button",{ name:"Create account" }).click();
    await page.getByLabel("Display name").fill("Campus Student");
    await page.getByLabel("Email",{exact:true}).fill("new@example.test");
    await page.getByLabel("Password",{exact:true}).fill("fixture-password");
    await page.getByLabel("Confirm password").fill("fixture-password");
    await page.getByRole("button",{name:"Create account"}).click();
    await expect(page.getByText("Complete the verification and try creating your account again.")).toBeVisible();
    expect(signups).toBe(0);
    expect(quotas).toEqual([]);
    await page.getByLabel("Fixture verification").fill("signup-fixture");
    await page.getByRole("button",{name:"Create account"}).click();
    await expect.poll(() => signups).toBe(1);
    await expect(page.getByLabel("Email", { exact: true })).not.toBeEditable();
    releaseSignup();
    await expect(page.getByRole("heading",{name:"Confirm your email"})).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue("new@example.test");
    expect(signups).toBe(1);
    expect(signupRedirect).toBe("http://127.0.0.1:3109");
    expect(quotas).toEqual(["student-sign-up-network","student-sign-up"]);
  } finally {
    releaseSignup();
    await new Promise<void>(resolve=>fixture.close(()=>resolve()));
  }
});

test("password sign-in isolates account limits and offers verification during unattributed traffic spikes", async ({ page }) => {
  const exhaustedEmail = "first@example.test";
  const accountHash = createHmac("sha256", "test-server-key").update(exhaustedEmail).digest("hex");
  const user = { id: "00000000-0000-4000-8000-000000000091", email: "second@example.test", email_confirmed_at: "2026-12-01T00:00:00Z" };
  const quotas: string[] = [];
  let aggregate: "open" | "limited" | "unavailable" = "open";
  let additionalCapacity = true;
  let providerAttempts = 0;
  const provider = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://localhost").pathname;
    response.setHeader("Content-Type", "application/json");
    if (path === "/rest/v1/rpc/campusbite_consume_attempt") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const quota = JSON.parse(raw);
      quotas.push(quota.p_bucket);
      if (quota.p_bucket === "student-sign-in-network" && aggregate === "unavailable") return response.writeHead(500).end("{}");
      const allowed = quota.p_bucket === "student-sign-in" ? quota.p_key_hash !== accountHash
        : quota.p_bucket === "student-sign-in-network" ? aggregate === "open" : additionalCapacity;
      return response.end(JSON.stringify(allowed));
    }
    if (path === "/auth/v1/token") {
      providerAttempts++;
      return response.end(JSON.stringify({ access_token: "fixture-signed-in-access", refresh_token: "fixture-signed-in-refresh",
        token_type: "bearer", expires_in: 3600, user }));
    }
    if (path === "/auth/v1/user") return response.end(JSON.stringify(user));
    return response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => provider.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    await page.route("https://challenges.cloudflare.com/turnstile/**", route => route.fulfill({
      contentType: "application/javascript", body: `window.turnstile = {
        render(container) {
          const input = document.createElement("input");
          input.name = "cf-turnstile-response";
          input.setAttribute("aria-label", "Fixture verification");
          container.append(input);
          return "fixture";
        }, remove() {}
      };`,
    }));
    const signIn = page.getByRole("button", { name: "Sign in", exact: true });
    const credentials = async (email: string) => {
      await page.goto("/sign-in");
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill("fixture-password");
    };
    await credentials(exhaustedEmail);
    await signIn.click();
    await expect(page.getByText("Please wait before trying again.")).toBeVisible();
    expect(quotas).toEqual(["student-sign-in"]);
    await credentials(user.email);
    await signIn.click();
    await expect(page).toHaveURL(/\/account$/);
    expect(providerAttempts).toBe(1);

    aggregate = "unavailable";
    await credentials(user.email);
    await signIn.click();
    await expect(page.getByText("Please wait before trying again.")).toBeVisible();
    await expect(page.getByLabel("Fixture verification")).toHaveCount(0);
    expect(providerAttempts).toBe(1);

    aggregate = "limited";
    await signIn.click();
    await expect(page.getByText("Complete the verification to sign in.")).toBeVisible();
    const challenge = page.getByLabel("Fixture verification");
    await challenge.fill("signup-fixture");
    await signIn.click();
    await expect(challenge).toHaveValue("");
    expect(quotas).not.toContain("student-sign-in-challenged");
    expect(providerAttempts).toBe(1);

    additionalCapacity = false;
    await challenge.fill("student-sign-in-fixture");
    await signIn.click();
    await expect(page.getByText("Please wait before trying again.")).toBeVisible();
    expect(quotas.at(-1)).toBe("student-sign-in-challenged");
    expect(providerAttempts).toBe(1);

    additionalCapacity = true;
    await challenge.fill("student-sign-in-fixture");
    await signIn.click();
    await expect(page).toHaveURL(/\/account$/);
    expect(providerAttempts).toBe(2);
  } finally { await new Promise<void>(resolve => provider.close(() => resolve())); }
});

test("a signed capture webhook verifies the provider payment before recording its event", async ({ request }) => {
  const events: unknown[] = [];
  const queued = new Set<string>();
  const fixture = createServer(async (req,res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    res.setHeader("Content-Type","application/json");
    if (path === "/rest/v1/razorpay_environment") return res.end(JSON.stringify({mode:"test"}));
    if (path === "/rest/v1/payment_webhook_queue") {
      if (req.method==="POST") {
        let body="";
        for await (const chunk of req) body+=chunk;
        const entry=JSON.parse(body);
        if (queued.has(entry.event_id)) return res.end("[]");
        queued.add(entry.event_id);
        return res.end(JSON.stringify([entry]));
      }
      return res.end(JSON.stringify([]));
    }
    if (path === "/rest/v1/commerce_orders") return res.end(JSON.stringify({provider_payment:null,amount_paise:100}));
    if (path === "/rest/v1/rpc/commerce_apply_razorpay_event") {
      let body = "";
      for await (const chunk of req) body += chunk;
      events.push(JSON.parse(body));
      return res.end("true");
    }
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve,reject) => fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    const data = JSON.stringify({event:"payment.captured",payload:{payment:{entity:{
      id:"pay_Captured",order_id:"order_Fixture",status:"captured",amount:100,currency:"INR",
    }}}});
    const response = await request.post("/api/payments/razorpay",{data,headers:{
      "x-razorpay-signature":createHmac("sha256","payment-webhook-fixture").update(data).digest("hex"),
      "x-razorpay-event-id":"fixture-delivery",
    }});
    expect(response.status()).toBe(204);
    const retry = await request.post("/api/payments/razorpay", {data, headers: {
      "x-razorpay-signature": createHmac("sha256","payment-webhook-fixture").update(data).digest("hex"),
    }});
    expect(retry.status()).toBe(204);
    expect(events).toEqual([{event_id:"entity:test:payment.captured:pay_Captured",kind:"payment.captured",payment_id:"pay_Captured",
      gateway_order:"order_Fixture",amount:100,currency:"INR",key_mode:"test"}]);
    for (const suffix of ["Partial","Split"]) {
      const data = JSON.stringify({event:"refund.processed",payload:{refund:{entity:{
        id:"rfnd_"+suffix,payment_id:"pay_"+suffix,status:"processed",amount:40,currency:"INR",
      }}}});
      const response=await request.post("/api/payments/razorpay",{data,headers:{
        "x-razorpay-signature":createHmac("sha256","payment-webhook-fixture").update(data).digest("hex"),
      }});
      expect(response.status()).toBe(suffix==="Split" ? 204 : 202);
    }
    expect(events.slice(1)).toEqual([{event_id:"entity:test:refund.processed:rfnd_Split",kind:"refund.processed",
        payment_id:"pay_Split",gateway_order:null,amount:100,currency:"INR",key_mode:"test"}]);
  } finally {
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});

test("the scheduled worker recovers a captured payment after the browser closes",async({request})=>{
  const order="00000000-0000-4000-8000-000000000099";
  const attempts:unknown[]=[];
  const captures:unknown[]=[];
  const runs:unknown[]=[];
  const fixture=createServer(async(req,res)=>{
    const path=new URL(req.url!,"http://localhost").pathname;
    let raw="";
    for await(const chunk of req) raw+=chunk;
    const body=raw ? JSON.parse(raw) : {};
    res.setHeader("Content-Type","application/json");
    if (path==="/rest/v1/razorpay_environment") return res.end(JSON.stringify({mode:"test"}));
    if (path==="/rest/v1/commerce_worker_runs") {
      if (req.method==="POST") return res.end(JSON.stringify({id:order}));
      runs.push(body); return res.writeHead(204).end();
    }
    if (path==="/rest/v1/rpc/claim_payment_recovery") return res.end(JSON.stringify([{id:order,provider_order:"order_Fixture",amount_paise:100}]));
    if (path==="/rest/v1/commerce_payment_attempts") {attempts.push(body); return res.writeHead(201).end();}
    if (path==="/rest/v1/rpc/commerce_apply_razorpay_event") {captures.push(body); return res.end("true");}
    if (path==="/rest/v1/commerce_orders" && req.method==="PATCH") return res.writeHead(204).end();
    if (path==="/rest/v1/rpc/expire_uncollected") return res.writeHead(204).end();
    if (["commerce_refund_jobs","claim_order_push","claim_payment_webhooks"].some(name=>path==="/rest/v1/rpc/"+name)) return res.end("[]");
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve,reject)=>fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    expect((await request.post("/api/jobs/commerce")).status()).toBe(401);
    const response=await request.post("/api/jobs/commerce",{headers:{authorization:"Bearer worker-fixture"}});
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({paymentRetries:0,webhookRetries:0});
    expect(attempts).toEqual([expect.objectContaining({payment_id:"pay_Recovered",order_id:order,status:"captured"})]);
    expect(captures).toEqual([expect.objectContaining({event_id:"recovery:pay_Recovered",gateway_order:"order_Fixture",amount:100,key_mode:"test"})]);
    expect(runs).toEqual([expect.objectContaining({outcome:"ok"})]);
  } finally {await new Promise<void>(resolve=>fixture.close(()=>resolve()));}
});

test("admin test checkout confirms capture and distinguishes authorization", async ({ page, context }) => {
  const user = { id:"00000000-0000-4000-8000-000000000085", email:"tyagiaayush3030@gmail.com", email_confirmed_at:"2026-11-19T00:00:00Z" };
  const fixture = createServer((req,res) => {
    res.setHeader("Content-Type","application/json");
    if (req.url === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (req.url === "/rest/v1/rpc/campusbite_owner_state") return res.end('"granted"');
    if (req.url === "/rest/v1/rpc/campusbite_consume_attempt") return res.end("true");
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve,reject) => fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    const session = { access_token:"local-admin-token",refresh_token:"local-refresh",expires_at:Math.floor(Date.now()/1000)+3600,user };
    await context.addCookies([{ name:"campusbite-staff",value:"base64-"+Buffer.from(JSON.stringify(session)).toString("base64url"),url:"http://127.0.0.1:3109" }]);
    for (const payment of ["pay_Authorized","pay_Captured"]) {
      const signature = createHmac("sha256","admin-payment-fixture").update("order_Fixture|"+payment).digest("hex");
      await page.route("https://checkout.razorpay.com/v1/checkout.js", route => route.fulfill({
        contentType:"text/javascript", body:`window.Razorpay = class { constructor(options){ this.options = options } open(){ this.options.handler(${JSON.stringify({razorpay_payment_id:payment,razorpay_signature:signature})}) } };`,
      }));
      await page.goto("/admin/payment-test");
      await page.getByRole("button",{name:"Test ₹1 payment"}).click();
      await expect(page.getByRole("status")).toContainText(payment === "pay_Captured" ? "Verified ₹1 test payment" : "Capture is unconfirmed");
      await page.unroute("https://checkout.razorpay.com/v1/checkout.js");
    }
  } finally {
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});

test("shared Supabase Auth supports opt-in loopback in a production build and remembers checkout", async ({ page, context }) => {
  await page.route("http://127.0.0.1:3110/auth/v1/authorize**", route => route.fulfill({ body: "Test provider" }));
  await page.goto("/sign-in?returnTo=checkout");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.waitForURL("http://127.0.0.1:3110/auth/v1/authorize**");
  const query = new URL(page.url()).searchParams;
  expect(query.get("redirect_to")).toBe("http://127.0.0.1:3109/auth/student/callback");
  expect(query.get("code_challenge")).toBeTruthy();
  const cookies = await context.cookies("http://127.0.0.1:3109/auth/student/callback");
  expect(cookies.find(cookie => cookie.name === "campusbite-student-return")).toMatchObject({
    value: encodeURIComponent("/checkout"), httpOnly: true, secure: false, sameSite: "Lax",
  });
  const provider = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/auth/v1/token?grant_type=pkce") {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      access_token: "fixture-access-token", refresh_token: "fixture-refresh-token", token_type: "bearer",
      expires_in: 3600, user: { id: "00000000-0000-4000-8000-000000000001", email: "student@example.test" },
    }));
  });
  await new Promise<void>((resolve, reject) => provider.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const callback = await page.request.get("/auth/student/callback?code=fixture", { maxRedirects: 0 });
    expect(callback.status()).toBe(303);
    expect(callback.headers().location).toBe("/checkout");
    expect((await context.cookies()).some(cookie => cookie.name === "campusbite-student-return")).toBe(false);
  } finally {
    await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});

test("an incomplete student callback returns to sign-in on the same host", async ({ request }) => {
  const response = await request.get("/auth/student/callback", { maxRedirects: 0 });
  expect(response.status()).toBe(303);
  expect(response.headers().location).toBe("/sign-in?error=google");
  expect(response.headers()["cache-control"]).toContain("no-store");
  const confirmation = await request.get("/auth/student/callback?flow=confirm", { maxRedirects: 0 });
  expect(confirmation.headers().location).toBe("/sign-in?error=confirm");
});

test("email confirmation works in a fresh browser without a PKCE cookie", async ({ request }) => {
  const token = "f".repeat(64);
  const template = await readFile("supabase/templates/confirm-signup.html", "utf8");
  const rendered = template.replaceAll("{{ .SiteURL }}", "https://staff.example.test")
    .replaceAll("{{ .RedirectTo }}", "http://127.0.0.1:3109")
    .replaceAll("{{ .TokenHash }}", token);
  const href = /href="([^"]+)"/.exec(rendered)?.[1];
  expect(href).toBeTruthy();
  const confirmationLink = new URL(href!.replaceAll("&amp;", "&"));
  expect(confirmationLink.origin).toBe("http://127.0.0.1:3109");
  expect(confirmationLink.searchParams.get("token_hash")).toBe(token);
  confirmationLink.searchParams.set("next", "https://untrusted.example.test");
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    res.setHeader("Content-Type", "application/json");
    if (req.url !== "/auth/v1/verify" || body.type !== "email" || body.token_hash !== token) return res.writeHead(400).end("{}");
    return res.end(JSON.stringify({
      access_token: "fixture-confirmed-access", refresh_token: "fixture-confirmed-refresh", token_type: "bearer",
      expires_in: 3600, user: { id: "00000000-0000-4000-8000-000000000001", email: "student@example.test" },
    }));
  });
  await new Promise<void>((resolve, reject) => provider.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const response = await request.get(confirmationLink.href, { maxRedirects: 0 });
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe("/account");
    expect(response.headers()["set-cookie"]).toContain("campusbite-student-auth");
  } finally { await new Promise<void>(resolve => provider.close(() => resolve())); }
});

test("pickup availability applies independent network and student quotas before reading any stall", async ({ context, page, request }) => {
  const quotas: { p_bucket: string; p_key_hash: string; p_limit: number }[] = [];
  const consumed = new Set<string>();
  const user = { id: "00000000-0000-4000-8000-000000000068", email: "student@example.test", email_confirmed_at: "2026-11-19T00:00:00Z" };
  let catalogCalls = 0;
  const fixture = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/rest/v1/rpc/campusbite_consume_attempt") {
      const quota = JSON.parse(raw);
      quotas.push(quota);
      const available = !consumed.has(quota.p_key_hash);
      consumed.add(quota.p_key_hash);
      return res.end(JSON.stringify(available));
    }
    if (req.url === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (req.url === "/rest/v1/rpc/commerce_pickup_availability") {
      catalogCalls++;
      return res.end('{"slots":[],"message":"Shop unavailable"}');
    }
    return res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const items = [{ id: "fixture-item", qty: 1, price: 100 }];
    expect((await request.post("/api/pickup-availability", { data: { stall: "unknown-one", items } })).status()).toBe(200);
    expect((await request.post("/api/pickup-availability", { data: { stall: "unknown-two", items } })).status()).toBe(429);
    const data = { stall: "unknown-three", items };
    expect((await request.post("/api/pickup-availability", { headers: { "x-real-ip": "192.0.2.18" }, data })).status()).toBe(200);
    const session = { access_token: "fixture-access", refresh_token: "fixture-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    await context.addCookies([{ name: "campusbite-student-auth", url: "http://127.0.0.1:3109",
      value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url") }]);
    expect((await page.request.post("/api/pickup-availability", { data })).status()).toBe(200);
    const denied = await page.request.post("/api/pickup-availability", { data });
    expect(denied.status()).toBe(429);
    expect(denied.headers()["retry-after"]).toBe("60");
    expect(catalogCalls).toBe(3);
    expect(quotas.map(quota => quota.p_bucket)).toEqual(Array(5).fill("pickup-availability"));
    expect(quotas.map(quota => quota.p_limit)).toEqual([1800, 1800, 1800, 60, 60]);
    expect(quotas[0].p_key_hash).toBe(quotas[1].p_key_hash);
    expect(quotas[3].p_key_hash).toBe(quotas[4].p_key_hash);
    expect(consumed.size).toBe(3);
  } finally { await new Promise<void>(resolve => fixture.close(() => resolve())); }
});

test("the vendor landing page and pickup quote preserve a rotated student cookie", async ({ context, page }) => {
  const user = { id: "00000000-0000-4000-8000-000000000081", email: "applicant@example.test", email_confirmed_at: "2026-11-19T00:00:00Z" };
  const expired = { user, access_token: "expired-access", refresh_token: "initial-refresh",
    expires_at: Math.floor(Date.now() / 1000) - 10, token_type: "bearer" };
  let refreshes = 0;
  const identities: unknown[] = [];
  const fixture = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/v1/token?grant_type=refresh_token" && JSON.parse(raw).refresh_token === expired.refresh_token) {
      refreshes++;
      return res.end(JSON.stringify({ ...expired, access_token: "fresh-access", refresh_token: "fresh-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600 }));
    }
    if (req.url === "/auth/v1/user" && req.headers.authorization === "Bearer fresh-access") return res.end(JSON.stringify(user));
    if (req.url === "/rest/v1/rpc/campusbite_consume_attempt") return res.end("true");
    if (req.url === "/rest/v1/rpc/commerce_pickup_availability") {
      identities.push(JSON.parse(raw).actor);
      return res.end('{"slots":[]}');
    }
    return res.end("[]");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  const resetCookie = () => context.addCookies([{ name: "campusbite-student-auth",
    value: "base64-" + Buffer.from(JSON.stringify(expired)).toString("base64url"), url: "http://127.0.0.1:3109" }]);
  const refreshToken = async () => {
    const cookie = (await context.cookies()).find(item => item.name === "campusbite-student-auth");
    return cookie && JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString()).refresh_token;
  };
  try {
    await resetCookie();
    const vendorPage = await page.request.get("/vendor");
    expect(vendorPage.ok()).toBe(true);
    expect(await refreshToken()).toBe("fresh-refresh");
    await resetCookie();
    const response = await page.request.post("/api/pickup-availability", {
      data: { stall: "test-shop", requestId: "00000000-0000-4000-8000-000000000082", items: [{ id: "tea", qty: 1, price: 100 }] },
    });
    expect(response.status()).toBe(200);
    expect(await refreshToken()).toBe("fresh-refresh");
    expect(identities).toEqual([user.id]);
    expect(refreshes).toBe(2);
  } finally { await new Promise<void>(resolve => fixture.close(() => resolve())); }
});

test("an applicant saves and reopens a draft, attaches a PDF, and submits the same application", async ({page, context, request}) => {
  const user = { id: "00000000-0000-4000-8000-000000000071", email: "owner@example.test", email_confirmed_at: "2026-11-19T00:00:00Z" };
  let application: Record<string, unknown> | undefined;
  const uploaded = new Set<string>();
  const fixture = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (url.pathname === "/rest/v1/rpc/campusbite_consume_attempt") return res.end("true");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (url.pathname.startsWith("/storage/v1/object/vendor-onboarding/") && req.method === "POST") {
      uploaded.add(url.pathname);
      return res.end(JSON.stringify({ Key: url.pathname }));
    }
    if (url.pathname.startsWith("/storage/v1/object/vendor-onboarding/") && req.method === "GET") {
      if (!uploaded.has(url.pathname)) return res.writeHead(404).end();
      return res.writeHead(200, { "Content-Type": "application/pdf" }).end("%PDF-1.4\n");
    }
    if (url.pathname === "/rest/v1/vendor_applications") {
      if (req.method === "POST") {
        application = { documents: [], review_note: "", created_at: user.email_confirmed_at, ...JSON.parse(raw) };
      } else {
        if (url.searchParams.get("email") !== "eq." + user.email) return res.writeHead(403).end();
        if (req.method === "PATCH") {
          if (!application || url.searchParams.get("revision") !== "eq." + application.revision) return res.end("[]");
          Object.assign(application, JSON.parse(raw));
        }
      }
      const rows = application ? [application] : [];
      return res.end(JSON.stringify(req.headers.accept?.includes("vnd.pgrst.object") ? application ?? null : rows));
    }
    return res.end("[]");
  });
  await new Promise<void>((resolve,reject) => fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    const session = { access_token:"local-applicant-token",refresh_token:"local-refresh",expires_at:Math.floor(Date.now()/1000)+3600,user };
    await context.addCookies([{ name:"campusbite-student-auth", value:"base64-"+Buffer.from(JSON.stringify(session)).toString("base64url"), url:"http://127.0.0.1:3109" }]);
    await page.goto("/vendor/onboarding");
    await page.getByRole("link",{name:"New application"}).click();
    await page.getByLabel("Shop name",{exact:true}).fill("Fourth Kitchen");
    const saveDraft = page.getByRole("button",{name:"Save draft"});
    const interrupted = "**/vendor/onboarding/new";
    await page.route(interrupted, route => route.request().method() === "POST" ? route.abort() : route.continue());
    await saveDraft.click();
    await expect(page.getByText("Could not confirm the save. Check My applications before trying again.")).toBeVisible();
    await expect(saveDraft).toBeEnabled();
    await expect(page.getByLabel("Shop name",{exact:true})).toHaveValue("Fourth Kitchen");
    expect(application).toBeUndefined();
    await page.unroute(interrupted);
    await saveDraft.click();
    await expect(page.getByRole("heading",{name:"Fourth Kitchen"})).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Shop name",{exact:true})).toHaveValue("Fourth Kitchen");
    await page.getByLabel("Registration or supporting PDF").setInputFiles({ name:"registration.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n") });
    await page.getByRole("button",{name:"Upload document"}).click();
    const pdf = page.getByRole("link",{name:"registration.pdf"});
    await expect(pdf).toBeVisible();
    expect(uploaded.size).toBe(1);
    const pdfPath = (await pdf.getAttribute("href"))!;
    expect((await request.get(pdfPath)).status()).toBe(404);
    const download = await page.request.get(pdfPath);
    expect(download.status()).toBe(200);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(download.headers()["content-type"]).toBe("application/pdf");
    expect(download.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(download.headers()["content-security-policy"]).toContain("object-src 'none'");
    expect(download.headers()["content-security-policy"]).toContain("sandbox");
    expect((await download.body()).toString()).toBe("%PDF-1.4\n");
    await page.getByLabel("Owner or contact name").fill("Shop owner");
    await page.getByLabel("Phone number").fill("9876543210");
    await page.getByRole("combobox",{name:"Food court",exact:true}).selectOption("block-41");
    await page.getByLabel("Exact stall location").fill("Stall 4");
    await page.getByLabel("Cuisine").fill("Snacks");
    await page.getByLabel("Opens (IST)",{exact:true}).fill("09:00");
    await page.getByLabel("Closes (IST)",{exact:true}).fill("18:00");
    await page.getByLabel("Food registration number").fill("Pilot registration");
    await page.getByLabel("I accept the pilot vendor agreement").check();
    await page.getByRole("button",{name:"Submit for review"}).click();
    await expect(page.getByRole("heading",{name:"Application details"})).toBeVisible();
    await expect(page.getByText("Submitted",{exact:true})).toBeVisible();
    expect(application?.agreement_version).toBe("pilot-v1");
    expect(application?.email).toBe(user.email);
  } finally {
    await new Promise<void>(resolve=>fixture.close(()=>resolve()));
  }
});

test("a manual shop requires a verified application before it can publish and open in the catalog", async ({ page, context }) => {
  const shop = { id:"00000000-0000-4000-8000-000000000081", name:"Campus Dosa", created_at:"2026-11-19T00:00:00Z" };
  const user = { id:"00000000-0000-4000-8000-000000000082",email:"tyagiaayush3030@gmail.com",email_confirmed_at:shop.created_at };
  let listing: Record<string,unknown> | undefined;
  let application: { id: string; shop_id: string; applicant_id: string; verified_at: string; status: string } | undefined;
  let orderingPaused = false;
  let catalogDown = false;
  const fixture = createServer(async (req,res) => {
    const url = new URL(req.url!,"http://localhost");
    res.setHeader("Content-Type","application/json");
    if (url.pathname === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (url.pathname === "/rest/v1/rpc/campusbite_owner_state") return res.end('"granted"');
    if (url.pathname === "/rest/v1/rpc/set_ordering_pause") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      orderingPaused = JSON.parse(raw).value;
      return res.end("null");
    }
    if (url.pathname === "/rest/v1/rpc/save_vendor_storefront") {
      let raw="";
      for await (const chunk of req) raw+=chunk;
      const body=JSON.parse(raw);
      if (body.target_shop!==shop.id || body.expected_revision!==-1) return res.writeHead(409).end();
      listing={...body.details,shop_id:shop.id,revision:1,photo:""};
      return res.end();
    }
    let rows: unknown[]=[];
    if (url.pathname === "/rest/v1/vendor_shops") rows=[shop];
    if (url.pathname === "/rest/v1/vendor_applications" && application) rows=[application];
    if (url.pathname === "/rest/v1/ordering_control") rows=[{ paused: orderingPaused }];
    if (url.pathname === "/rest/v1/commerce_menu" && catalogDown) return res.writeHead(503).end("{}");
    if (url.pathname === "/rest/v1/commerce_stalls" && listing && url.searchParams.get("shop_id")!=="is.null") {
      const embedded = url.searchParams.get("select")?.includes("vendor_applications!inner(");
      const filter = "vendor_shops.vendor_applications.";
      const visible = application?.status === "approved" && application.applicant_id && application.verified_at &&
        url.searchParams.get(filter + "status") === "eq.approved" &&
        url.searchParams.get(filter + "applicant_id") === "not.is.null" && url.searchParams.get(filter + "verified_at") === "not.is.null";
      if (!embedded || visible) rows=[listing];
    }
    res.setHeader("Content-Range","*/"+rows.length);
    return res.end(JSON.stringify(req.headers.accept?.includes("vnd.pgrst.object") ? rows[0] ?? null : rows));
  });
  await new Promise<void>((resolve,reject)=>fixture.once("error",reject).listen(3110,"127.0.0.1",resolve));
  try {
    const session={access_token:"local-admin-token",refresh_token:"local-refresh",expires_at:Math.floor(Date.now()/1000)+3600,user};
    await context.addCookies([{name:"campusbite-staff",value:"base64-"+Buffer.from(JSON.stringify(session)).toString("base64url"),url:"http://127.0.0.1:3109"}]);
    await page.goto("/admin/vendors");
    await page.getByRole("link",{name:/Campus Dosa/}).click();
    await expect(page.getByRole("heading",{name:"Campus Dosa"})).toBeVisible();
    await expect(page.getByLabel("Publish in the student directory")).toBeDisabled();
    await expect(page.getByRole("link", { name: "Open public storefront" })).toHaveCount(0);
    application = { id: user.id, shop_id: shop.id, applicant_id: user.id, verified_at: shop.created_at, status: "approved" };
    await page.reload();
    await page.getByRole("combobox",{name:"Food court",exact:true}).selectOption("block-41");
    await page.getByLabel("Exact location").fill("Block 41 counter 3");
    await page.getByLabel("Cuisine").fill("South Indian");
    await page.getByLabel("Opens (IST)").fill("08:00");
    await page.getByLabel("Closes (IST)").fill("20:00");
    await page.getByLabel("Publish in the student directory").check();
    await page.getByRole("button",{name:"Save storefront"}).click();
    await page.getByRole("link",{name:"Open public storefront"}).click();
    await expect(page).toHaveURL(/\/stalls\/campus-dosa$/);
    await expect(page.getByRole("heading",{name:"Campus Dosa"})).toBeVisible();
    await expect(page.getByText("Block 41 counter 3",{exact:true})).toBeVisible();
    expect(listing?.enabled).toBe(false);
    expect((await page.request.get("/stalls/unknown-kitchen")).status()).toBe(404);
    expect((await page.request.get("/products/unknown-item")).status()).toBe(404);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "No vendors listed at this food court yet" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Campus Dosa" })).toHaveCount(0);
    await page.getByRole("button", { name: "Show Near Block 41 vendors" }).click();
    await expect(page.getByRole("heading", { name: "Campus Dosa" })).toBeVisible();
    await page.goto("/order-online");
    await expect(page.getByText("Campus ordering is paused.", { exact: false })).toHaveCount(0);
    await page.goto("/admin/orders");
    catalogDown = true;
    await page.getByRole("button", { name: "Pause new campus orders" }).click();
    await expect(page.getByRole("button", { name: "Resume campus checkout" })).toBeVisible();
    for (const path of ["/", "/order-online"]) {
      await page.goto(path);
      await expect(page.getByText("Campus menus are temporarily unavailable.", { exact: false })).toBeVisible();
      await expect(page.getByText("Campus ordering is paused.", { exact: false })).toHaveCount(0);
    }
    await page.goto("/stalls/campus-dosa");
    await expect(page.getByRole("heading", { name: "This page could not load" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Choose a vendor" })).toBeVisible();
    catalogDown = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Campus Dosa" })).toBeVisible();
    for (const path of ["/", "/order-online"]) {
      await page.goto(path);
      await expect(page.getByText("Campus ordering is paused.", { exact: false })).toBeVisible();
      await expect(page.getByText("Campus menus are temporarily unavailable.", { exact: false })).toHaveCount(0);
    }
    await page.goto("/admin/orders");
    await page.getByRole("button", { name: "Resume campus checkout" }).click();
    await expect(page.getByRole("button", { name: "Pause new campus orders" })).toBeVisible();
  } finally {
    await new Promise<void>(resolve=>fixture.close(()=>resolve()));
  }
});

test("payment journal and unresolved webhook pages keep independent offsets", async ({ page, context }) => {
  const user = { id: "00000000-0000-4000-8000-000000000083", email: "tyagiaayush3030@gmail.com", email_confirmed_at: "2026-11-19T00:00:00Z" };
  const fixture = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    const offset = Number(url.searchParams.get("offset") ?? 0);
    switch (url.pathname) {
      case "/auth/v1/user": return res.end(JSON.stringify(user));
      case "/rest/v1/rpc/campusbite_owner_state": return res.end('"granted"');
      case "/rest/v1/rpc/commerce_ops_metrics": return res.end('{"paid":0,"accepted":0,"missed":0,"uncollected":0}');
      case "/rest/v1/payment_journal":
        return res.end(JSON.stringify(Array.from({ length: 26 }, (_, index) => ({
          id: index + offset, order_id: user.id, kind: "capture", payment: `journal-${offset + index}`, amount_paise: 100,
        }))));
      case "/rest/v1/payment_webhook_queue":
        return res.end(JSON.stringify(Array.from({ length: 26 }, (_, index) => ({
          event_id: index + offset, payment: `webhook-${offset + index}`, attempts: 12,
        }))));
      default: return res.end("[]");
    }
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const session = { access_token: "local-admin-token", refresh_token: "local-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    await context.addCookies([{ name: "campusbite-staff", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), url: "http://127.0.0.1:3109" }]);
    await page.goto("/admin/finance?journalPage=2");
    await expect(page.getByText("Payment · journal-25", { exact: true })).toBeVisible();
    await expect(page.getByText(/^webhook-0 ·/)).toBeVisible();
    await page.getByRole("navigation", { name: "Unresolved delivery pages" }).getByRole("link", { name: "Next" }).click();
    await expect(page.getByText(/^webhook-25 ·/)).toBeVisible();
    await expect(page.getByText("Payment · journal-25", { exact: true })).toBeVisible();
  } finally { await new Promise<void>(resolve => fixture.close(() => resolve())); }
});

test("admin navigation keeps the current workspace visible during a slow shop query", async ({ page, context }) => {
  const user = { id: "00000000-0000-4000-8000-000000000002", email: "tyagiaayush3030@gmail.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
  let releaseShops = () => {};
  const holdShops = new Promise<void>(resolve => { releaseShops = resolve; });
  let waiting = false;
  const firstShop = { id: "00000000-0000-4000-8000-000000000010", name: "First kitchen", created_at: user.email_confirmed_at };
  const newShop = { ...firstShop, id: "00000000-0000-4000-8000-000000000020", name: "Second kitchen" };
  const shops = [firstShop];
  const grants: { shop_id: string; email: string; role: string }[] = [];
  const fixture = createServer(async (req, res) => {
    const path = req.url?.split("?")[0];
    res.setHeader("Content-Type", "application/json");
    if (path === "/auth/v1/user") return res.end(JSON.stringify(user));
    if (path === "/rest/v1/rpc/campusbite_owner_state") return res.end('"granted"');
    const query = new URL(req.url!, "http://localhost").searchParams;
    let body = "";
    for await (const chunk of req) body += chunk;
    if (path === "/rest/v1/vendor_shops" && req.method === "POST") {
      shops.push(newShop);
      return res.end(JSON.stringify({ id: newShop.id }));
    }
    if (path === "/rest/v1/vendor_shops" && req.method === "GET") {
      waiting = true;
      await holdShops;
      const id = query.get("id");
      return res.end(JSON.stringify(id ? shops.filter(shop => id === "eq." + shop.id) : shops));
    }
    if (path === "/rest/v1/vendor_access") {
      if (req.method === "POST") {
        const grant = JSON.parse(body);
        if (grants.some(existing => existing.shop_id === grant.shop_id && existing.email === grant.email)) {
          return res.writeHead(409).end('{"code":"23505","message":"Duplicate member"}');
        }
        grants.push(grant);
        return res.writeHead(201).end();
      }
      const rows = grants.filter(g => "eq." + g.shop_id === query.get("shop_id"));
      if (req.method === "PATCH") {
        const target = rows.find(g => "eq." + g.email === query.get("email") && "eq." + g.role === query.get("role"));
        if (target) target.role = JSON.parse(body).role;
        return res.end(JSON.stringify(target ? [target] : []));
      }
      return res.end(JSON.stringify(rows));
    }
    res.setHeader("Content-Range", "*/0");
    res.end("[]");
  });
  await new Promise<void>((resolve, reject) => fixture.once("error", reject).listen(3110, "127.0.0.1", resolve));
  try {
    const session = { access_token: "local-test-token", refresh_token: "local-test-refresh", expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    await context.addCookies([{ name: "campusbite-staff", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), url: "http://127.0.0.1:3109" }]);
    await page.goto("/admin");
    const nav = page.getByRole("navigation", { name: "Admin navigation" });
    await nav.getByRole("link", { name: "Access Management" }).click();
    await expect.poll(() => waiting).toBe(true);
    await expect(nav).toBeVisible();
    await expect(page.getByRole("heading", { name: "CampusBite Admin" })).toBeVisible();
    releaseShops();
    await expect(page.getByRole("heading", { name: "Access Management" })).toBeVisible();
    await expect(page.getByLabel("Approved email")).toHaveCount(0);
    await page.getByRole("button", { name: "Select shop First kitchen" }).click();
    await expect(page.getByRole("heading", { name: "Grant access to First kitchen" })).toBeVisible();
    await page.getByLabel("Vendor shop name").fill(newShop.name);
    await page.getByRole("button", { name: "Create shop" }).click();
    await expect(page.getByRole("heading", { name: "Grant access to Second kitchen" })).toBeVisible();
    const email = "member@example.test";
    await page.getByLabel("Approved email").fill(email);
    await page.getByRole("button", { name: "Grant access to Second kitchen" }).click();
    const memberRole = page.getByLabel(`Role for ${email}`);
    await expect(memberRole).toHaveValue("staff");
    await page.getByLabel("Approved email").fill(email);
    await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("owner");
    await page.getByRole("button", { name: "Grant access to Second kitchen" }).click();
    await expect(page.getByText("This person already has access. Use Change role below.")).toBeVisible();
    expect(grants).toEqual([{ shop_id: newShop.id, email, role: "staff" }]);
    await memberRole.selectOption("manager");
    await page.getByRole("button", { name: "Change role" }).click();
    await expect.poll(() => grants).toEqual([{ shop_id: newShop.id, email, role: "manager" }]);
    await page.getByRole("button", { name: "Select shop First kitchen" }).click();
    await expect(page.getByRole("heading", { name: "People with access to First kitchen" })).toBeVisible();
    await expect(memberRole).toHaveCount(0);
  } finally {
    releaseShops();
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});
