import Link from "next/link";
import { Empty } from "@/components/ui";

export default function NotFound() {
  return <Empty title="This page is unavailable">
    <Link className="button" href="/order-online">Browse campus vendors</Link>
  </Empty>;
}
