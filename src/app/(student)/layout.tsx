import { Installable } from "@/components/installable";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <><Installable />{children}</>;
}
