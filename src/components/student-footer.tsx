import Link from "next/link";
import { MapPin } from "lucide-react";
import { Brand } from "./ui";

export function StudentFooter({ prefetch }: { prefetch?: false }) {
  return <footer className="student-footer">
    <div className="wrap">
      <div className="footer-columns">
        <div className="footer-brand">
          <Brand prefetch={prefetch} />
          <p>Order ahead from campus cafés and food stalls and spend less of your break in line.</p>
          <p className="row"><MapPin size={17} /> Lovely Professional University</p>
        </div>
        <nav aria-label="Explore CampusBite">
          <h2>Explore CampusBite</h2>
          <Link prefetch={prefetch} href="/">Home</Link>
          <Link prefetch={prefetch} href="/order-online">Order Online</Link>
          <Link prefetch={prefetch} className="footer-about" href="/about">About CampusBite</Link>
          <Link prefetch={prefetch} href="/#campus-reviews">Reviews</Link>
          <Link prefetch={prefetch} href="/vendor">Vendor portal</Link>
        </nav>
        <nav aria-label="Help and policies">
          <h2>Help and policies</h2>
          <Link prefetch={prefetch} href="/support">Support</Link>
          <Link prefetch={false} href="/orders">Track my order</Link>
          <Link prefetch={prefetch} href="/pickup-refunds">Pickup &amp; Refunds</Link>
          <Link prefetch={prefetch} href="/privacy-policy">Privacy Policy</Link>
          <Link prefetch={prefetch} href="/terms-of-service">Terms of Service</Link>
        </nav>
      </div>
      <div className="footer-note">© CampusBite</div>
    </div>
  </footer>;
}
