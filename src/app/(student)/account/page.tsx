import Link from "next/link";
import { AccountDetails } from "@/components/live-student-account";
import { studentSettings } from "@/lib/student-auth";

// The whole page can be prefetched. No identity or order data enters the router cache.
export default function AccountPage() {
  return <div className="narrow">
    <h1>Your account</h1>
    <section className="panel panel-pad stack">
      <nav aria-label="Account shortcuts" className="row wrap-row">
        <Link className="button secondary" href="/orders" prefetch={false}>My Orders</Link>
        <Link className="text-link" href="/about" prefetch={false}>About CampusBite</Link>
      </nav>
      {studentSettings() ? <AccountDetails /> : <p>Student accounts are temporarily unavailable. Please try again later.</p>}
    </section>
  </div>;
}
