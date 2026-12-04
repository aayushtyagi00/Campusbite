"use server";

import { revalidatePath, updateTag } from "next/cache";
import { weekdays, type WeeklyHours } from "./campus";
import { staffService } from "./staff/supabase";
import { vendorSession } from "./staff/vendor-session";
import { allowAttempt } from "./staff/access";
import { orderUuid } from "./commerce";
import { menuPhotoPath } from "./menu-photos";

export async function fulfillOrder(id: string, next: string, code: string, reason = "") {
  if (!orderUuid.test(id) || !["accepted","rejected","preparing","ready","collected"].includes(next)
    || (next === "collected" && !/^\d{6}$/.test(code))) return { error: "Check the pickup code and order action." };
  if (next === "rejected" && (typeof reason !== "string" || !reason.trim() || reason.trim().length > 300)) return { error: "Enter a reason of up to 300 characters." };
  const session = await vendorSession(true);
  if (!session) return { error: "Sign in again to update this order." };
  const result = next === "rejected"
    ? await session.client.rpc("vendor_reject_order", { order_id: id, reason: reason.trim() })
    : await session.client.rpc("commerce_fulfill", { order_id: id, next_status: next, submitted_code: code });
  if (result.error || !result.data) return { error: "The order may have changed. Refresh and check the pickup code or deadline." };
  if (next === "rejected") updateTag("campusbite-storefronts");
  return {};
}

type FormState = { message: string; error?: boolean };
const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const failure = (message: string) => ({ error: true, message });
const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
const validRevision = (value: number) => Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
function wholeNumber(form: FormData, name: string, min: number, max: number) {
  const text = field(form, name);
  const value = Number(text);
  return /^\d+$/.test(text) && value >= min && value <= max ? value : null;
}
function refreshCatalog(page: string) {
  updateTag("campusbite-storefronts");
  revalidatePath("/vendor/" + page);
}

export async function saveAvailability(shop: string, revision: number, _: FormState, form: FormData) {
  const session = await vendorSession(true);
  if (!session) return failure("Sign in again.");
  const opening = field(form,"opening"), closing = field(form,"closing");
  const slots = Number(field(form,"slots")), basket = Number(field(form,"basket"));
  const closures = [...new Set(field(form,"closures").split(/[,\s]+/).filter(Boolean))];
  if (!orderUuid.test(shop) || !validRevision(revision) || !validTime.test(opening) || !validTime.test(closing) || opening === closing ||
    !Number.isInteger(slots) || slots < 1 || slots > 100 || !Number.isInteger(basket) || basket < 1 || basket > 8)
    return failure("Check the opening hours, pickup capacity and basket size.");
  if (closures.length > 90 || closures.some(day => !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day))
    return failure("Use up to 90 closure dates in YYYY-MM-DD format.");
  const minutes = Number(field(form,"minutes"));
  if (!Number.isInteger(minutes) || minutes<1 || minutes>60) return failure("Choose a pickup window between 1 and 60 minutes.");
  const weekly: WeeklyHours = {};
  for (const day of weekdays) {
    const mode = field(form,day);
    if (mode === "regular") continue;
    if (mode === "closed") { weekly[day] = null; continue; }
    const opens = field(form,day+"-opens"), closes = field(form,day+"-closes");
    if (mode !== "custom" || !validTime.test(opens) || !validTime.test(closes) || opens === closes)
      return failure("Check the opening and closing times for "+day+".");
    weekly[day] = {opens,closes};
  }
  const result = await session.client.rpc("vendor_set_schedule", { target_shop: shop, expected_revision: revision,
    opening, closing, slots, basket, closures, weekly, minutes, paused: form.has("paused") });
  if (result.error) return failure("Could not save availability. Reload to check the latest settings and your shop access.");
  refreshCatalog("availability");
  return { message: "Availability saved." };
}

export async function savePickupPolicy(shop:string, revision:number, _:FormState, form:FormData) {
  const session=await vendorSession(true);
  if (!session) return failure("Sign in again.");
  const advance = wholeNumber(form, "advance", 15, 360);
  const acceptance = wholeNumber(form, "acceptance", 30, 300);
  const buffer = wholeNumber(form, "buffer", 0, 30);
  const cutoff = wholeNumber(form, "cutoff", 0, 180);
  const holding = wholeNumber(form, "holding", 5, 240);
  if (!orderUuid.test(shop) || !validRevision(revision) || advance === null || acceptance === null ||
      buffer === null || cutoff === null || (field(form, "holding") && holding === null)) {
    return failure("Check the allowed pickup timing ranges.");
  }
  const {error}=await session.client.rpc("vendor_set_pickup_policy",{target_shop:shop,expected_revision:revision,
    advance,acceptance,buffer,cutoff,holding});
  if (error) return failure("Check the allowed ranges and reload the latest shop settings.");
  refreshCatalog("availability");
  return {message:"Pickup timing saved."};
}

export async function saveCategory(shop: string, previous: string, _: FormState, form: FormData) {
  if (typeof shop !== "string" || !orderUuid.test(shop)) return failure("Reload the latest menu.");
  const session = await vendorSession(true);
  if (!session) return failure("Sign in again.");
  const name = field(form,"name");
  if (!name || name.length>60 || name.toLowerCase()==="all") return failure("Choose a name of 1–60 characters other than All.");
  const {error} = await session.client.rpc("vendor_save_category",{target_shop:shop,previous_name:previous,new_name:name});
  if (error) return failure(error.code==="P0001" ? error.message : "Could not save this category. Check your shop access.");
  refreshCatalog("menu");
  return {message:previous ? "Category renamed." : "Category created."};
}

export async function writeMenuItem(shop: string, itemId: string | null, revision: number, _: FormState, form: FormData) {
  if (!orderUuid.test(shop) || (itemId ? !validRevision(revision) : revision !== -1)) return failure("Reload the latest menu.");
  const session = await vendorSession(true);
  if (!session) return failure("Sign in again.");
  const name = field(form,"name"), description = field(form,"description"), diet = field(form,"diet");
  const priceText = field(form,"price"), price = Math.round(Number(priceText)*100), prep = Number(field(form,"prep"));
  const category = field(form,"category"), status = field(form,"status");
  if (!name || name.length>100 || !description || description.length>500 || !diet || diet.length>80 ||
      !/^\d+(\.\d{1,2})?$/.test(priceText) || price<100 || price>1000000 || !Number.isInteger(prep) || prep<1 || prep>50 ||
      !category || category.length>60 || !["available","sold_out","archived"].includes(status))
    return failure("Check the item details, price and prep time.");
  const upload = form.get("upload");
  const replacingPhoto = upload instanceof File && upload.size > 0;
  let photo = field(form,"photo");
  if (!replacingPhoto && photo && !/^[\w-]+$/.test(photo) && !menuPhotoPath(photo, shop)) {
    return failure("Invalid menu photo. Choose a replacement image.");
  }
  let previousPhoto = "";
  if (itemId) {
    const listing = await session.client.from("commerce_stalls").select("slug").eq("shop_id", shop).maybeSingle();
    if (listing.error || !listing.data) return failure("Shop storefront unavailable.");
    const current = await session.client.from("commerce_menu").select("photo,revision")
      .eq("id", itemId).eq("stall_slug", listing.data.slug).maybeSingle();
    if (current.error || !current.data || current.data.revision !== revision) return failure("Reload the latest menu.");
    previousPhoto = current.data.photo;
  }
  // Uploaded photos belong to the item that uploaded them until it replaces or removes them.
  if (!replacingPhoto && menuPhotoPath(photo, shop) && photo !== previousPhoto) return failure("Invalid menu photo.");
  const units = field(form,"stock");
  if (units && (!/^\d+$/.test(units) || !Number.isSafeInteger(Number(units)) || Number(units)>1000000))
    return failure("Enter a whole stock count between 0 and 1,000,000, or leave it blank for unlimited stock.");
  let uploadedPath: string | undefined;
  const service = staffService();
  const storage = service?.storage.from("menu-photos");
  if (replacingPhoto) {
    if (!service || !storage || upload.size>3145728) return failure("Choose a JPG, PNG or WebP image under 3 MB.");
    const access = await session.client.from("vendor_access").select("role").eq("shop_id",shop).eq("email",session.email).maybeSingle();
    if (!access.data || access.data.role === "staff") return failure("Shop management access required.");
    if (!await allowAttempt(service, "menu-photo-upload", session.email, 60, 3600)) return failure("Please wait before uploading another photo.");
    const bytes = Buffer.from(await upload.arrayBuffer());
    const ext = bytes.subarray(0,3).toString("hex")==="ffd8ff" ? "jpg" :
      bytes.subarray(0,8).toString("hex")==="89504e470d0a1a0a" ? "png" :
      bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP" ? "webp" : null;
    if (!ext) return failure("Choose a JPG, PNG or WebP image.");
    uploadedPath = shop+"/"+crypto.randomUUID()+"."+ext;
    const result = await storage.upload(uploadedPath,bytes,{ contentType: "image/"+(ext==="jpg"?"jpeg":ext) });
    if (result.error) return failure("Image upload failed. Please retry.");
    photo = "menu:"+uploadedPath;
  }
  const result = await session.client.rpc("vendor_write_item",{ target_shop:shop,item_id:itemId ?? crypto.randomUUID(),
    expected_revision:revision,fields:{name,category,description,price,prep,diet,photo,stock_remaining:units ? Number(units) : null,archived:status==="archived",sold_out:status!=="available"} });
  if (result.error) {
    if (uploadedPath && result.status >= 400 && result.status < 500) await storage?.remove([uploadedPath]);
    if (result.error.message.includes("units held in checkout")) return failure(result.error.message);
    return failure("Could not save the item. Reload to check the latest item and your shop access.");
  }
  const replaced = previousPhoto !== photo ? menuPhotoPath(previousPhoto, shop) : null;
  if (replaced && service && storage) {
    const [items, storefronts] = await Promise.all([
      service.from("commerce_menu").select("id").eq("photo", previousPhoto).limit(1),
      service.from("commerce_stalls").select("slug").eq("photo", previousPhoto).limit(1),
    ]);
    if (!items.error && !storefronts.error && !items.data.length && !storefronts.data.length) await storage.remove([replaced]);
  }
  refreshCatalog("menu");
  return {message:"Menu item saved."};
}
