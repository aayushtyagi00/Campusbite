import { StudentShell } from "@/components/student-shell";
import { campusCourts, liveStorefronts } from "@/lib/commerce";
import { liveCommerce } from "@/lib/student-auth";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const [storefronts, courts] = await Promise.all([liveStorefronts(), campusCourts()]);
  return <StudentShell storefronts={{ ...storefronts, live: liveCommerce() }} courts={courts}>{children}</StudentShell>;
}
