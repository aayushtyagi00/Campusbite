import { notFound } from "next/navigation";
import { liveStorefronts } from "@/lib/commerce";

// liveStorefronts shares a single read between page and layout within the request.
export async function publicStall(params: Promise<{ id: string }>) {
  const [{ id }, catalog] = await Promise.all([params, liveStorefronts()]);
  if (catalog.catalogUnavailable) throw new Error("Catalog could not be loaded");
  const stall = catalog.stalls.find(item => item.id === id);
  if (!stall) notFound();
  return { stall, catalog };
}
