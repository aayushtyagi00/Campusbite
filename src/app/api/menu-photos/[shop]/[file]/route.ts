import { orderUuid } from "@/lib/commerce";
import { supabaseProjectUrl } from "@/lib/deployment-config.mjs";
import { menuPhotoFile } from "@/lib/menu-photos";

export async function GET(_: Request, { params }: { params: Promise<{shop:string;file:string}> }) {
  const {shop,file} = await params;
  const project = supabaseProjectUrl(process.env.SUPABASE_URL);
  if (!orderUuid.test(shop) || !menuPhotoFile.test(file) || !project) return new Response(null,{status:404});
  project.pathname = `${project.pathname.replace(/\/+$/, "")}/storage/v1/object/public/menu-photos/${shop}/${file}`;
  return Response.redirect(project, 307);
}
