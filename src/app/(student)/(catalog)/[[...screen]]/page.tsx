import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { StallMenu, StudentPage } from "@/components/student";
import { StudentHelp } from "@/components/student-help";
import { studentSettings } from "@/lib/student-auth";
import { StudentRecovery } from "@/components/student-recovery";
import { recoveryGrant } from "@/lib/student-recovery";
import { liveOrderHistory, liveStorefronts, orderUuid } from "@/lib/commerce";
import { turnstileConfiguration } from "@/lib/deployment-config.mjs";
import { LiveStudentAccount } from "@/components/live-student-account";

const routes = new Set(["court", "order-online", "about", "bag", "checkout", "sign-in", "recovery", "orders"]);
const helpRoutes = ["support", "privacy-policy", "terms-of-service", "pickup-refunds"] as const;
const detail = new Set(["stalls", "products"]);

async function StudentOrderPage({ section }: { section: "orders" | "checkout" }) {
  return <StudentPage section={section} history={await liveOrderHistory(section === "orders")} />;
}

async function renderStall(id: string) {
  const catalog = await liveStorefronts();
  if (catalog.catalogUnavailable) throw new Error("Catalog could not be loaded");
  const stall = catalog.stalls.find(item => item.id === id);
  if (!stall) notFound();
  return <StallMenu stall={stall} products={catalog.products.filter(item => item.stall === id)} orderingPaused={catalog.orderingPaused} />;
}

export default async function Page({ params, searchParams }: {
  params: Promise<{ screen?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { screen = [] } = await params;
  const { siteKey } = turnstileConfiguration();
  if (screen[0] === "orders" && (screen.length !== 1 || Object.keys(await searchParams).length)) redirect("/orders");
  const help = helpRoutes.find(route => screen.length === 1 && screen[0] === route);
  if (help) return <StudentHelp section={help} />;
  if (screen[0] === "recovery" && (screen.length === 1 || (screen.length === 2 && orderUuid.test(screen[1])))) {
    if (!studentSettings()) return <div className="narrow"><h1>Student recovery is temporarily unavailable</h1></div>;
    return <StudentRecovery key={screen[1] ?? "recovery"} linkAttempt={screen[1]} grantAttempt={(await recoveryGrant())?.attempt}
      siteKey={siteKey} />;
  }
  if (screen.length > 2 || (screen.length === 1 && !routes.has(screen[0])) || (screen.length === 2 && !detail.has(screen[0]))) notFound();
  if (screen.length === 2 && screen[0] === "stalls") return renderStall(screen[1]);
  if (screen.length === 2 && screen[0] === "products") {
    const catalog = await liveStorefronts();
    if (catalog.catalogUnavailable) throw new Error("Catalog could not be loaded");
    if (!catalog.products.some(item => item.id === screen[1])) notFound();
  }
  if (screen[0] === "sign-in") {
    if (!studentSettings()) return <div className="narrow"><h1>Student accounts are temporarily unavailable</h1>
      <p>Please try again once student sign-in has been configured.</p></div>;
    const query = await searchParams;
    return <LiveStudentAccount section="sign-in" siteKey={siteKey}
      returnTo={query.returnTo === "checkout" ? "checkout" : undefined} googleError={query.error === "google"}
      confirmationError={query.error === "confirm"} deviceLogout={query.logout === "device"} />;
  }
  if (screen[0] === "orders" || screen[0] === "checkout") {
    return <Suspense fallback={<p role="status">Loading {screen[0] === "orders" ? "your orders" : "checkout"}…</p>}>
      <StudentOrderPage section={screen[0]} />
    </Suspense>;
  }
  const section = screen[0] ?? "home";
  const browse = section === "home" || section === "order-online" || section === "court";
  return <StudentPage section={section} id={screen[1]} siteKey={siteKey}
    catalogUnavailable={browse && (await liveStorefronts()).catalogUnavailable} />;
}
