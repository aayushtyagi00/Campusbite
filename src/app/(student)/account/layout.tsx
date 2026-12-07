import { StudentShell } from "@/components/student-shell";
import { campusCourts } from "@/lib/commerce";

export default async function Layout({ children }: { children: React.ReactNode }) {
  return <StudentShell courts={await campusCourts()}>{children}</StudentShell>;
}
