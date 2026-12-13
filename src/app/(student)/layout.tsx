import { AccountVisitProvider } from "@/components/account-visit";
import { Installable } from "@/components/installable";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AccountVisitProvider><Installable />{children}</AccountVisitProvider>;
}
