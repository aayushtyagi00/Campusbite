import { MenuSession } from "@/components/stall-menu";
import { publicStall } from "./catalog";

// Validate before streaming so an unknown or unpublished stall still returns HTTP 404.
export default async function StallLayout({ children, params }: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { stall, catalog } = await publicStall(params);
  return <MenuSession key={stall.id} id={stall.id} version={catalog.menuVersion} expiresAt={catalog.menuExpiresAt}>{children}</MenuSession>;
}
