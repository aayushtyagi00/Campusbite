import "server-only";

import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { foodCourts, type FoodCourt } from "./campus";
import type { FoodCourtId, Fulfillment, Stall } from "./campus";
import { supabaseProjectUrl } from "./deployment-config.mjs";
import type { StudentOrderHistory } from "./student-order-types";
import { liveCommerce, studentIdentity } from "./student-auth";
import type { CommerceMenuRow, Storefront } from "./staff/database";

export const commerceDb = () => {
  const url = supabaseProjectUrl(process.env.SUPABASE_URL)?.href;
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secret) throw new Error("Commerce database is unavailable");
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
};

export const orderUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function catalogProduct({ stall_slug, sold_out, stock_remaining, ...item }: CommerceMenuRow) {
  return { ...item, stall: stall_slug, soldOut: sold_out || stock_remaining === 0 };
}

const catalogLifetimeSeconds = 30;
const activeStorefronts = unstable_cache(async (_project: string) => {
  const db = commerceDb();
  const columns = [
    "slug", "display_name", "location", "cuisine", "court", "photo", "opens", "closes", "capacity", "enabled",
    "vendor_paused", "closed_dates", "basket_limit", "weekly_hours", "pickup_minutes",
  ] as const;
  type PublicStorefront = Pick<Storefront, typeof columns[number]> & Partial<Pick<Storefront, "holding_minutes">>;
  const application = "vendor_shops!inner(id,vendor_applications!inner(id))";
  const storefrontQuery = (includeHoldingMinutes: boolean) =>
    db.from("commerce_stalls").select(
      [...columns, ...(includeHoldingMinutes ? ["holding_minutes"] : []), application].join(",")
    )
      .eq("published", true).eq("standing", "approved")
      .eq("vendor_shops.vendor_applications.status", "approved")
      .not("vendor_shops.vendor_applications.applicant_id", "is", null)
      .not("vendor_shops.vendor_applications.verified_at", "is", null)
      .order("display_name")
      .overrideTypes<PublicStorefront[], { merge: false }>();
  const [storefronts, menu, control] = await Promise.all([
    storefrontQuery(true),
    db.from("commerce_menu").select("id,stall_slug,name,category,description,price,prep,diet,photo,sold_out,stock_remaining").eq("archived", false).order("name"),
    db.from("ordering_control").select("paused").eq("singleton", true).maybeSingle(),
  ]);
  // Older databases can serve the catalog before the optional pickup holding policy is installed.
  const listings = storefronts.error?.code === "42703" && storefronts.error.message.includes("commerce_stalls.holding_minutes")
    ? await storefrontQuery(false)
    : storefronts;
  if (listings.error || menu.error) throw new Error("Catalog is unavailable");
  const stalls: Stall[] = listings.data.map(row => ({
    id: row.slug, name: row.display_name, location: row.location, cuisine: row.cuisine, photo: row.photo,
    opening: row.opens?.slice(0, 5) ?? "", closing: row.closes?.slice(0, 5) ?? "",
    holdingMinutes: row.holding_minutes, weeklyHours: row.weekly_hours, pickupMinutes: row.pickup_minutes,
    foodCourt: row.court as FoodCourtId, capacity: row.capacity, closedDates: row.closed_dates, basketLimit: row.basket_limit, paused: !row.enabled || row.vendor_paused, approval: "Approved",
  }));
  const published = new Set(stalls.map(stall => stall.id));
  const catalog = {
    stalls, products: (menu.data as CommerceMenuRow[]).filter(item => published.has(item.stall_slug)).map(catalogProduct),
    orderingPaused: control.data?.paused,
  };
  // Revalidation may advance the expiry without changing any public menu data.
  return {
    ...catalog,
    menuVersion: createHash("sha256").update(JSON.stringify(catalog)).digest("base64url"),
    menuExpiresAt: Date.now() + catalogLifetimeSeconds * 1000,
  };
}, ["campusbite-storefronts"], { tags: ["campusbite-storefronts"], revalidate: catalogLifetimeSeconds });

const loadCourts=unstable_cache(async (_project:string):Promise<readonly FoodCourt[]>=>{
  const {data,error}=await commerceDb().from("food_courts").select("id,name").order("position").order("name");
  return error || !data?.length ? foodCourts : data;
},["campusbite-courts"],{revalidate:30});

export async function campusCourts() {
  return loadCourts(process.env.SUPABASE_URL ?? "").catch(()=>foodCourts);
}

export const liveStorefronts = cache(async () => {
  const project = process.env.SUPABASE_URL?.trim();
  const live = liveCommerce();
  if (!live && !project && !process.env.SUPABASE_SECRET_KEY?.trim()) {
    return { products: [], stalls: [], menuVersion: "", menuExpiresAt: 0, orderingPaused: false, catalogUnavailable: false };
  }
  try {
    const storefronts = await activeStorefronts(project ?? "");
    return { ...storefronts, orderingPaused: storefronts.orderingPaused ?? live, catalogUnavailable: false };
  } catch {
    return { products: [], stalls: [], menuVersion: "", menuExpiresAt: 0, orderingPaused: live, catalogUnavailable: true };
  }
});

export async function liveOrderHistory(includeOrders: boolean): Promise<StudentOrderHistory> {
  try {
    const actor = await studentIdentity();
    if (!actor) return { signedIn: false, orders: [] };
    if (!includeOrders) return { signedIn: true, orders: [] };
    const { data, error } = await commerceDb().from("commerce_orders")
      .select("id,detail,pickup_at,pickup_minutes,amount_paise,status,accept_until,provider_payment,latest_payment_attempt,refund,holding_until,events,support,support_reply,support_state,created_at")
      .eq("student_id", actor.id).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    const active = data.filter(row=>["accepted","preparing","ready"].includes(row.status));
    const codes = new Map<string,string>();
    if (active.length) {
      const result=await commerceDb().rpc("student_pickup_codes",{actor:actor.id,targets:active.map(order=>order.id)});
      if (result.error) throw result.error;
      for (const row of result.data) codes.set(row.id,row.code);
    }
    return { signedIn: true, preferences: { orderAlerts: actor.profile.orderAlerts, refundAlerts: actor.profile.refundAlerts }, orders: data.map(row => {
      const start = Date.parse(row.pickup_at);
      return {
        ...row.detail, id: row.id, total: row.amount_paise, slot: { start, end: start + (row.pickup_minutes ?? 10) * 60_000 },
        status: row.status as Fulfillment, placed: Date.parse(row.created_at), deadline: Date.parse(row.accept_until) || 0,
        payment: row.provider_payment ? "Verified" : row.latest_payment_attempt==="failed" ? "Failed" : "Pending",
        holdingUntil: row.holding_until, refund: row.refund, code: codes.get(row.id) ?? "", events: row.events, support_reply: row.support_reply, support_state: row.support_state, support: row.support ?? undefined,
      };
    }) };
  } catch {
    return { signedIn: false, orders: [], unavailable: true };
  }
}
