import { StallMenu } from "@/components/stall-menu";
import { publicStall } from "./catalog";

export default async function StallPage({ params }: { params: Promise<{ id: string }> }) {
  const { stall, catalog } = await publicStall(params);
  return <StallMenu stall={stall} products={catalog.products.filter(item => item.stall === stall.id)} orderingPaused={catalog.orderingPaused} />;
}
