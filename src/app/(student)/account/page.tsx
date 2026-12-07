import { LiveStudentAccount } from "@/components/live-student-account";
import { studentIdentity, studentSettings } from "@/lib/student-auth";

export default async function AccountPage() {
  if (!studentSettings()) return <div className="narrow"><h1>Student accounts are temporarily unavailable</h1>
    <p>Please try again once student sign-in has been configured.</p></div>;
  const actor = await studentIdentity(false, { throwOnUnavailable: true });
  return <LiveStudentAccount key={actor?.id ?? "guest"} section="account" email={actor?.email} profile={actor?.profile} />;
}
