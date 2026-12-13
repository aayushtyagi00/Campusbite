import { createServer } from "node:http";
import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:3109";
const sessionCookie = "campusbite-student-auth";
const first = {
  id: "00000000-0000-4000-8000-000000000301", email: "account-one@example.test",
  email_confirmed_at: "2026-11-30T00:00:00Z", user_metadata: { campusbite_name: "First fixture student" },
};
const second = {
  id: "00000000-0000-4000-8000-000000000302", email: "account-two@example.test",
  email_confirmed_at: "2026-11-30T00:00:00Z", user_metadata: { campusbite_name: "Second fixture student" },
};
const previousOrderName = "First student's fixture order";
const currentOrderName = "Second student's fixture order";

test.use({ baseURL: origin });

test("mobile Account opens safely and history respects a same-browser session switch", async ({ page, context }) => {
  let releaseIdentity!: () => void;
  const heldIdentity = new Promise<void>(resolve => { releaseIdentity = resolve; });
  let holdFirstIdentity = false;
  let failIdentity = false;
  let identityReads = 0;
  let refreshes = 0;
  const logouts: string[] = [];
  const orderOwners: string[] = [];

  const provider = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const bearer = req.headers.authorization;
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/auth/v1/token") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const input = JSON.parse(raw);
      if (url.searchParams.get("grant_type") === "refresh_token" && input.refresh_token === "expired-refresh") {
        refreshes++;
        return res.end(JSON.stringify({ ...session(first, "first-access"), refresh_token: "rotated-first-refresh" }));
      }
      if (url.searchParams.get("grant_type") === "password" && input.email === second.email) {
        return res.end(JSON.stringify(session(second, "second-access")));
      }
    }
    if (url.pathname === "/auth/v1/user" && (bearer === "Bearer first-access" || bearer === "Bearer second-access")) {
      identityReads++;
      if (holdFirstIdentity && bearer === "Bearer first-access") await heldIdentity;
      if (failIdentity) return res.writeHead(503).end('{"message":"Fixture identity temporarily unavailable."}');
      return res.end(JSON.stringify(bearer === "Bearer first-access" ? first : second));
    }
    if (url.pathname === "/auth/v1/logout" && bearer) {
      logouts.push(bearer);
      return res.writeHead(204).end();
    }
    if (url.pathname === "/rest/v1/rpc/campusbite_consume_attempt") return res.end("true");
    if (url.pathname === "/rest/v1/commerce_orders") {
      const owner = url.searchParams.get("student_id");
      orderOwners.push(owner ?? "missing");
      const name = owner === `eq.${first.id}` ? previousOrderName : owner === `eq.${second.id}` ? currentOrderName : null;
      return res.end(JSON.stringify(name ? [order(owner === `eq.${first.id}` ? first.id : second.id, name)] : []));
    }
    if (url.pathname === "/rest/v1/ordering_control") return res.end('{"paused":false}');
    if (url.pathname.startsWith("/rest/v1/")) return res.end("[]");
    return res.writeHead(401).end('{"message":"Unexpected test credentials."}');
  });
  await new Promise<void>((resolve, reject) => provider.once("error", reject).listen(3110, "127.0.0.1", resolve));

  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const account = nav.getByRole("link", { name: "Account", exact: true });
  const home = nav.getByRole("link", { name: "Home Page", exact: true });
  const guestPrompt = page.getByRole("link", { name: "Sign in or register" });
  const firstEmail = page.getByText(first.email, { exact: true });
  const secondEmail = page.getByText(second.email, { exact: true });
  const profile = page.getByRole("textbox", { name: "Display name" });
  const loading = page.getByRole("status").filter({ hasText: "Loading account…" });

  try {
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Select Food Court/ })).toBeEnabled();
    await account.click();
    await expect(guestPrompt).toBeVisible();
    expect(identityReads).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(origin + "/");

    const writeSession = (value: ReturnType<typeof session>) => context.addCookies([{
      name: sessionCookie, value: "base64-" + Buffer.from(JSON.stringify(value)).toString("base64url"),
      url: origin, httpOnly: true, sameSite: "Lax",
    }]);
    await writeSession(session(first, "first-access"));
    const [prefetch] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === "/account" && response.request().headers().rsc === "1"),
      page.reload(),
    ]);
    await expect(page.getByRole("button", { name: /Select Food Court/ })).toBeEnabled();
    expect(prefetch.ok()).toBe(true);
    expect(await prefetch.request().headerValue("cookie")).toContain(sessionCookie + "=");
    expect(prefetch.headers()["cache-control"]).toMatch(/private.*no-store|no-store.*private/i);
    expect(identityReads).toBe(0);
    const prefetchedBody = await prefetch.text();
    for (const privateText of [first.email, first.user_metadata.campusbite_name, previousOrderName, "Sign in or register"]) {
      expect(prefetchedBody).not.toContain(privateText);
    }
    expect(identityReads).toBe(0);

    await writeSession({ ...session(first, "expired-access"), refresh_token: "expired-refresh", expires_at: 1 });
    holdFirstIdentity = true;
    await account.click();
    await expect.poll(() => identityReads).toBeGreaterThan(0);
    await expect(loading).toBeVisible();
    await expect(page.getByRole("link", { name: "My Orders" })).toHaveAttribute("href", "/orders");
    await expect(page.getByRole("link", { name: "About CampusBite" })).toHaveAttribute("href", "/about");
    expect(orderOwners).toEqual([]);
    await expect(guestPrompt).toHaveCount(0);
    await expect(firstEmail).toHaveCount(0);
    releaseIdentity();
    holdFirstIdentity = false;
    await expect(firstEmail).toBeVisible();
    await expect(profile).toHaveValue(first.user_metadata.campusbite_name);
    expect(refreshes).toBe(1);
    const rotated = (await context.cookies(origin)).find(cookie => cookie.name === sessionCookie);
    expect(rotated?.httpOnly).toBe(true);
    expect(JSON.parse(Buffer.from(rotated!.value.slice("base64-".length), "base64url").toString()).refresh_token)
      .toBe("rotated-first-refresh");

    await home.click();
    await expect(page).toHaveURL(origin + "/");
    failIdentity = true;
    await account.click();
    const retry = page.getByRole("button", { name: /^(try again|retry)$/i });
    await expect(retry).toBeVisible();
    await expect(guestPrompt).toHaveCount(0);
    await expect(firstEmail).toHaveCount(0);
    failIdentity = false;
    await retry.click();
    await expect(firstEmail).toBeVisible();

    await page.getByRole("link", { name: "My Orders" }).click();
    await expect(page.getByText(previousOrderName, { exact: true })).toBeVisible();
    await page.goBack();
    await expect(firstEmail).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(origin + "/sign-in");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    expect(logouts).toEqual(["Bearer first-access"]);
    expect((await context.cookies(origin)).some(cookie => cookie.name === sessionCookie)).toBe(false);

    // Capture DOM updates as well as settled UI when traversing an already visited route.
    const leaked: string[] = [];
    const previousMarkers = [first.email, first.user_metadata.campusbite_name, previousOrderName];
    await page.exposeFunction("recordPreviousStudent", (value: string) => leaked.push(value));
    function watchPreviousStudent(markers: string[]) {
      const inspect = () => {
        const main = document.querySelector("main");
        if (!main) return;
        const content = [main.innerText, ...Array.from(main.querySelectorAll("input"), input => input.value)].join("\n");
        for (const marker of markers) if (content.includes(marker)) {
          void (window as Window & { recordPreviousStudent?(value: string): Promise<void> }).recordPreviousStudent?.(marker);
        }
      };
      inspect();
      new MutationObserver(inspect).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["value"] });
    }
    await page.addInitScript(watchPreviousStudent, previousMarkers);
    await page.evaluate(watchPreviousStudent, previousMarkers);
    await page.goBack();
    await expect(page).toHaveURL(origin + "/account");
    await expect(guestPrompt).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(origin + "/sign-in");

    const guestResponse = await page.request.get("/account/profile");
    expect(guestResponse.status()).toBe(204);
    expect(guestResponse.headers()["cache-control"]).toMatch(/private.*no-store/);
    const guestHeaders: Record<string, string>[] = [{}, { RSC: "1", "Next-Router-Prefetch": "1" }];
    for (const path of ["/account", "/orders"]) {
      for (const headers of guestHeaders) {
        const response = await page.request.get(path, { headers });
        expect(response.ok()).toBe(true);
        expect(response.headers()["cache-control"]).toMatch(/private.*no-store|no-store.*private/i);
        expect(response.headers()["content-security-policy"]).toBeTruthy();
        const body = await response.text();
        for (const marker of previousMarkers) expect(body).not.toContain(marker);
      }
    }

    await page.getByLabel("Email", { exact: true }).fill(second.email);
    await page.getByLabel("Password", { exact: true }).fill("fixture-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(secondEmail).toBeVisible();
    await expect(profile).toHaveValue(second.user_metadata.campusbite_name);
    await page.getByRole("link", { name: "My Orders" }).click();
    await expect(page.getByText(currentOrderName, { exact: true })).toBeVisible();
    await expect(page.getByText(previousOrderName, { exact: true })).toHaveCount(0);
    await page.goBack();
    await expect(secondEmail).toBeVisible();
    await page.goForward();
    await expect(page.getByText(currentOrderName, { exact: true })).toBeVisible();

    // Even a fully prefetched Account page must contain no personalized fields.
    const beforeShell = identityReads;
    for (const headers of guestHeaders) {
      const shell = await page.request.get("/account", { headers });
      expect(shell.headers()["cache-control"]).toMatch(/private.*no-store/);
      const text = await shell.text();
      for (const marker of [...previousMarkers, second.email, second.user_metadata.campusbite_name, second.id, currentOrderName]) {
        expect(text).not.toContain(marker);
      }
    }
    expect(identityReads).toBe(beforeShell);
    const details = await page.request.get("/account/profile");
    expect(details.headers()["cache-control"]).toMatch(/private.*no-store/);
    expect(details.headers()["cross-origin-resource-policy"]).toBe("same-origin");
    expect(await details.json()).toEqual({
      email: second.email,
      profile: { name: second.user_metadata.campusbite_name, orderAlerts: true, refundAlerts: true },
    });
    for (const [path, ownData] of [["/account/profile", second.email], ["/orders", currentOrderName]]) {
      const response = await page.request.get(path, { headers: { RSC: "1" } });
      expect(response.ok()).toBe(true);
      expect(response.headers()["cache-control"]).toMatch(/private.*no-store|no-store.*private/i);
      const body = await response.text();
      expect(body).toContain(ownData);
      for (const marker of previousMarkers) expect(body).not.toContain(marker);
    }

    expect(new Set(orderOwners)).toEqual(new Set([`eq.${first.id}`, `eq.${second.id}`]));
    const cachedPaths = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const all = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()));
      return all.flat().map(request => new URL(request.url).pathname);
    });
    expect(cachedPaths).toContain("/offline.html");
    expect(cachedPaths.filter(path => path.startsWith("/account") || path === "/orders")).toEqual([]);
    expect(leaked).toEqual([]);
  } finally {
    releaseIdentity();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  }
});

test("a slow Account response cannot replace the next visit, including Back", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route("**/account/profile", async route => {
    const user = ++reads === 1 ? first : second;
    if (user === first) await hold;
    await route.fulfill({ json: { email: user.email, profile: { name: user.user_metadata.campusbite_name } } });
  });
  try {
    await page.goto("/");
    const account = page.getByRole("link", { name: "Account", exact: true });
    await expect(page.getByRole("button", { name: /Select Food Court/ })).toBeEnabled();
    expect(reads).toBe(0);
    await account.click();
    await expect.poll(() => reads).toBe(1);
    await page.getByRole("link", { name: "About CampusBite" }).click();
    await expect(page).toHaveURL(origin + "/about");
    await page.goBack();
    await expect(page.getByText(second.email, { exact: true })).toBeVisible();
    release();
    await expect(page.getByLabel("Display name")).toHaveValue(second.user_metadata.campusbite_name);
    await expect(page.getByText(first.email, { exact: true })).toHaveCount(0);
    expect(reads).toBe(2);
    // A restored browser document must check the active session before showing private fields.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await expect(page.getByLabel("Display name")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(page.getByLabel("Display name")).toHaveValue(second.user_metadata.campusbite_name);
    expect(reads).toBe(3);
  } finally {
    release();
  }
});

function session(user: typeof first, access: string) {
  return { user, access_token: access, refresh_token: `${access}-refresh`, token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600 };
}

function order(id: string, name: string) {
  return { id, detail: { name }, amount_paise: 4500, status: "collected", pickup_at: "2026-11-30T05:00:00Z",
    created_at: "2026-11-30T04:30:00Z", events: [], refund: "None" };
}

test.describe("mobile storefront navigation", () => {
  test.use({ baseURL: "http://127.0.0.1:3108" });

  test("the first menu is usable during refresh without warming every stall", async ({ page }) => {
    const warmed = new Set<string>();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let refreshes = 0;
    await page.route(url => url.pathname.startsWith("/stalls/"), async route => {
      const request = route.request();
      if (request.headers()["next-router-prefetch"]) {
        warmed.add(new URL(request.url()).pathname);
      } else {
        refreshes++;
        await held;
      }
      await route.continue();
    });
    try {
      const shell = page.waitForResponse(async response =>
        new URL(response.url()).pathname === "/stalls/campus-wraps" &&
        !!response.request().headers()["next-router-prefetch"] &&
        (await response.text()).includes("PendingMenu"));
      await page.goto("/");
      await shell;
      expect([...warmed]).toEqual(["/stalls/campus-wraps"]);
      expect(refreshes).toBe(0);
      await page.getByRole("link", { name: /Campus Wraps/ }).click();
      await expect(page).toHaveURL(/\/stalls\/campus-wraps$/);
      await expect.poll(() => refreshes).toBe(1);
      await expect(page.getByRole("button", { name: "Add Mint Wrap" })).toBeEnabled();
      await page.getByRole("button", { name: "Wraps", exact: true }).click();
      await page.getByRole("button", { name: "Add Mint Wrap" }).click();
      await expect(page.getByRole("link", { name: "Cart, 1 item" })).toBeVisible();
      const refreshed = page.waitForResponse(response =>
        new URL(response.url()).pathname === "/stalls/campus-wraps" && !response.request().headers()["next-router-prefetch"]);
      release();
      await refreshed;
      await expect(page.getByRole("button", { name: "Add one Mint Wrap" })).toBeEnabled();
      await expect(page.getByRole("button", { name: "Wraps", exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.goBack();
      await expect(page.getByRole("link", { name: /Campus Wraps/ })).toBeVisible();
      const tea = page.getByRole("link", { name: /Courtyard Tea/ });
      await tea.evaluate(card => card.scrollIntoView({ block: "center" }));
      await expect.poll(() => [...warmed]).toEqual(["/stalls/campus-wraps", "/stalls/courtyard-tea"]);
      await tea.click();
      await expect(page.getByRole("button", { name: "Add Ginger Tea" })).toBeEnabled();
      await expect(page.getByRole("heading", { level: 1, name: "Courtyard Tea" })).toBeVisible();
    } finally {
      release();
    }
  });

  test("a delayed stall link shows feedback and lets the latest tap win", async ({ page, request }) => {
    let releaseStall!: () => void;
    const holdStall = new Promise<void>(resolve => { releaseStall = resolve; });
    // The browser clock is past catalog expiry, so only a skeleton is safe.
    await page.clock.setFixedTime(Date.now() + 60_000);
    let requests = 0;
    await page.route(/\/stalls\/campus-wraps(?:\?|$)/, async route => {
      if (route.request().headers()["next-router-prefetch"]) return route.continue();
      requests++;
      await holdStall;
      await route.continue();
    });

    const home = page.getByRole("link", { name: "Home Page", exact: true });
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    const online = navigation.getByRole("link", { name: "Order Online", exact: true });
    const stall = page.getByRole("link", { name: /Campus Wraps/ });
    const menuHeading = page.getByRole("heading", { name: "Campus Wraps", exact: true, level: 1 });
    const cart = page.getByRole("link", { name: "Cart, 1 item" });
    try {
      await page.goto("/");
      await expect(page.getByRole("button", { name: /Select Food Court/ })).toBeEnabled();
      await expect(stall).toBeVisible();
      expect(requests).toBe(0);

      await stall.click();
      await expect.poll(() => requests).toBeGreaterThan(0);
      await expect(page.getByRole("status").filter({ hasText: "Loading menu…" })).toBeVisible();
      await expect(menuHeading).toHaveCount(0);
      await online.click();
      await expect(page).toHaveURL(/\/order-online$/);
      releaseStall();
      await expect(page.getByRole("heading", { name: "Order Online", exact: true })).toBeVisible();

      await home.click();
      await expect(page).toHaveURL("http://127.0.0.1:3108/");
      for (let visit = 0; visit < 2; visit++) {
        await stall.click();
        await expect(page).toHaveURL(/\/stalls\/campus-wraps$/);
        await expect(menuHeading).toBeVisible();
        if (visit === 0) await page.getByRole("button", { name: "Add Mint Wrap" }).click();
        else await expect(page.getByRole("button", { name: "Add one Mint Wrap" })).toBeEnabled();
        await expect(cart).toBeVisible();
        await expect(page.getByRole("link", { name: "Choose a vendor" })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL("http://127.0.0.1:3108/");
        await expect(cart).toBeVisible();
        await expect(stall).toBeVisible();
      }

      await page.getByRole("button", { name: /Select Food Court/ }).click();
      await page.getByRole("dialog", { name: "Select Food Court" }).getByRole("button", { name: "Near Block 41" }).click();
      await navigation.getByRole("link", { name: "Account", exact: true }).click();
      await expect(page).toHaveURL(/\/account$/);
      await expect(page.getByRole("link", { name: "Sign in or register" })).toBeVisible();
      await expect(cart).toBeVisible();
      await expect(page.getByRole("button", { name: "Select Food Court, Near Block 41" })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL("http://127.0.0.1:3108/");

      await page.getByRole("link", { name: /Block 41 Kitchen/ }).click();
      await expect(page).toHaveURL(/\/stalls\/block-41-kitchen$/);
      await expect(page.getByRole("heading", { name: "Menu is being updated" })).toBeVisible();
      await page.getByRole("link", { name: "Choose a vendor" }).click();
      await expect(page).toHaveURL(/\/order-online$/);

      const hiddenVendor = await request.get("/stalls/rolling-kitchen");
      expect(hiddenVendor.status()).toBe(404);
      expect(await hiddenVendor.text()).toContain("This page is unavailable");
    } finally {
      releaseStall();
    }
  });
});
