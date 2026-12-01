import Link from "next/link";
import { commerceDb } from "@/lib/commerce";
import { money } from "@/lib/campus";
import { Notice } from "./ui";
import { retryReviewedWebhook } from "@/lib/admin-order-actions";

const labels:Record<string,string>={capture:"Payment",refund:"Refund",extra_capture:"Extra payment",extra_refund:"Extra payment refunded"};

export async function AdminFinance({ journalPage, webhookPage }: { journalPage: number; webhookPage: number }) {
  const db=commerceDb();
  const size = 25;
  const journalFrom = (journalPage - 1) * size;
  const webhookFrom = (webhookPage - 1) * size;
  const pageHref = (journal: number, webhook: number) => `/admin/finance?journalPage=${journal}&webhookPage=${webhook}`;
  const [entries,webhooks,runs,metrics]=await Promise.all([
    db.from("payment_journal").select("id,order_id,kind,payment,amount_paise,recorded_at").order("id",{ascending:false}).range(journalFrom,journalFrom+size),
    db.from("payment_webhook_queue").select("event_id,payment,error,attempts,due").or("error.not.is.null,attempts.gte.12").is("completed_at",null)
      .order("attempts",{ascending:false}).order("due").order("event_id").range(webhookFrom,webhookFrom+size),
    db.from("commerce_worker_runs").select("started_at,finished_at,outcome").order("started_at",{ascending:false}).limit(1),
    db.rpc("commerce_ops_metrics"),
  ]);
  if (entries.error || webhooks.error || runs.error || metrics.error) return <Notice>Could not load payment records.</Notice>;
  const latest=runs.data[0];
  return <div className="stack"><section className="panel panel-pad stack">
    <h1>Payment journal</h1><p>Customer payments and refunds in INR. Vendor settlements await the platform fee agreement.</p>
    {entries.data.slice(0,size).map(row=><div key={row.id} className="staff-data-row">
      <Link className="text-link" href={"/admin/orders?reference="+row.order_id}>CB-{row.order_id.slice(0,8).toUpperCase()}</Link>
      <span>{labels[row.kind]} · {row.payment}</span><strong>{money(row.amount_paise)}</strong>
    </div>)}
    {!entries.data.length && <p>No recorded payments.</p>}
    <nav className="row" aria-label="Payment journal pages">
      {journalPage > 1 && <Link href={pageHref(journalPage - 1, webhookPage)}>Previous</Link>}
      {entries.data.length > size && <Link href={pageHref(journalPage + 1, webhookPage)}>Next</Link>}
    </nav>
  </section><section className="panel panel-pad stack"><h2>Payment operations</h2>
    <p>Last seven days · {metrics.data.paid} paid · {metrics.data.accepted} accepted · {metrics.data.missed} missed acceptances · {metrics.data.uncollected} uncollected.</p>
    {metrics.data.accepted_due>0 && <p>{metrics.data.on_time_due} of {metrics.data.accepted_due} accepted orders with elapsed windows were ready on time.</p>}
    {metrics.data.failed_push>0 && <p>{metrics.data.failed_push} notifications exhausted their delivery retries.</p>}
    <p>{latest ? "Last worker run · "+latest.started_at+" · "+latest.outcome : "Waiting for the first scheduled worker run."}</p>
    <Link className="text-link" href="/admin/orders?view=exceptions">Orders requiring payment review</Link>
    {webhooks.data.length>0 && <h3>Unresolved webhook deliveries</h3>}
    {webhooks.data.slice(0,size).map(event=><div key={event.event_id}>
      <p>{event.payment} · {event.error || "Verification pending"} · {event.attempts} scheduled attempts</p>
      {event.attempts>=12 && <form action={retryReviewedWebhook.bind(null,event.event_id)}>
        <button className="button secondary">Retry after review</button>
      </form>}
    </div>)}
    <nav className="row" aria-label="Unresolved delivery pages">
      {webhookPage > 1 && <Link href={pageHref(journalPage, webhookPage - 1)}>Previous</Link>}
      {webhooks.data.length > size && <Link href={pageHref(journalPage, webhookPage + 1)}>Next</Link>}
    </nav>
  </section></div>;
}
