import { ClipboardList, Gauge, LayoutGrid, LockKeyhole, ShieldCheck, Store, CookingPot, CalendarClock, Wallet } from "lucide-react";
import Link from "next/link";
import { NavigationHint } from "./navigation-hint";
import { staffSignOut } from "@/lib/staff/actions";
import { liveCommerce } from "@/lib/student-auth";
import { Brand } from "./ui";
import { PushControl } from "./push-control";

const links = {
  vendor: [
    ["/vendor/board", "Order board", LayoutGrid], ["/vendor/menu", "Menu editor", CookingPot],
    ["/vendor/availability", "Availability", CalendarClock], ["/vendor/onboarding", "Onboarding", ClipboardList],
    ["/vendor/earnings", "Earnings", Wallet],
  ],
  admin: [
    ["/admin", "Overview", Gauge], ["/admin/applications", "Vendor applications", ClipboardList],
    ["/admin/vendors", "Current Vendors", Store], ["/admin/access", "Access Management", ShieldCheck],
    ["/admin/finance","Payment journal",Wallet], ["/admin/security","Authenticator",ShieldCheck],
    ["/admin/payment-test", "Test payment", Wallet],
  ],
} as const;

const commerceLink = ["/admin/orders", "Commerce operations", LayoutGrid] as const;

export function OpsShell({ area, path, email, shop, staffOnly, verificationRequired, children }: {
  area: keyof typeof links;
  path: string;
  email: string;
  shop?: string;
  staffOnly?: boolean;
  verificationRequired?: boolean;
  children: React.ReactNode;
}) {
  const items = area === "admin" && liveCommerce() ? [...links.admin, commerceLink] : links[area];
  return <div className="ops">
    <aside className="ops-sidebar">
      <Brand />
      <span className="eyebrow ops-area">{area === "vendor" ? "Vendor workspace" : "Admin workspace"}</span>
      <nav aria-label={area === "vendor" ? "Vendor navigation" : "Admin navigation"}>
        {items.filter(([href]) => !staffOnly || href === "/vendor/board").map(([href, label, Icon]) =>
          verificationRequired && href !== path
            ? <span key={href} role="link" aria-disabled="true"><Icon size={18} aria-hidden="true" />{label}<LockKeyhole size={14} className="push" aria-hidden="true" /></span>
            : <Link key={href} href={shop ? href + "?shop=" + shop : href} aria-current={path === href ? "page" : undefined}>
              <Icon size={18} aria-hidden="true" />{label}<NavigationHint />
            </Link>
        )}
      </nav>
      <Link className="text-link ops-return" href={area === "vendor" ? "/vendor" : "/"}>{area === "vendor" ? "Vendor homepage" : "Student website"}<NavigationHint /></Link>
      <form action={staffSignOut.bind(null, area)} className="ops-sign-out"><button className="button secondary compact">Sign out</button></form>
    </aside>
    <main className="ops-main" id="main">
      <div className="staff-identity"><ShieldCheck size={17} aria-hidden="true" /><span>{email}</span></div>
      {children}
      {!verificationRequired && <PushControl audience={area} shop={shop} />}
    </main>
  </div>;
}
