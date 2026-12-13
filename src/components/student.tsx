"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, MapPin, Search, Utensils, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { defaultFoodCourt, foodCourts, money, pickupSlots, slotLabel, stallsAtCourt, type Product, type Stall } from "@/lib/campus";
import { previewTime, update, useClock, usePreview, usePreviewReady } from "@/lib/preview";
import { Back, Empty, Photo, Status } from "./ui";
import type { StudentOrderHistory } from "@/lib/student-order-types";
import { Quantity } from "./quantity";
import { CampusReviews } from "./campus-reviews";
import { HomeGuide } from "./home-guide";
import { NavigationHint } from "./navigation-hint";

const Checkout = dynamic(() => import("./student-flow").then(module => module.Checkout), {
  loading: () => <p role="status">Loading your bag…</p>,
});
const StudentOrders = dynamic(() => import("./student-flow").then(module => module.StudentOrders), {
  loading: () => <p role="status">Loading your orders…</p>,
});

const homePurpose = "CampusBite helps students at Lovely Professional University browse campus cafés and food stalls, choose a pickup window, and track their orders.";

export function StudentPage({ section, id, history, siteKey, catalogUnavailable = false }: {
  section: string; id?: string; history?: StudentOrderHistory; siteKey?: string; catalogUnavailable?: boolean;
}) {
  switch (section) {
    case "about": return <About />;
    case "products": return <ProductDetail key={id} id={id} />;
    case "bag": return <Checkout />;
    case "checkout": return <Checkout checkout history={history} />;
    case "orders": return <StudentOrders history={history ?? { signedIn: false, orders: [] }} />;
    default: return <Explore key={section} section={section} siteKey={siteKey} catalogUnavailable={catalogUnavailable} />;
  }
}

function Explore({ section, siteKey, catalogUnavailable }: { section: string; siteKey?: string; catalogUnavailable: boolean }) {
  const data = usePreview();
  const ready = usePreviewReady();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const home = section === "home";
  const court = section === "court";
  const courts = data.courts ?? foodCourts;
  const selectedCourt = courts.find(item => item.id === data.foodCourt) ?? foodCourts[0];
  const courtVendors = stallsAtCourt(data.stalls, selectedCourt.id);
  const otherCourts = courtVendors.length ? [] : courts.filter(court => court.id !== selectedCourt.id && stallsAtCourt(data.stalls, court.id).length);
  const menus = useMemo(() => {
    const grouped = new Map<string, Product[]>();
    for (const product of data.products) {
      if (product.archived) continue;
      const menu = grouped.get(product.stall);
      if (menu) menu.push(product);
      else grouped.set(product.stall, [product]);
    }
    return grouped;
  }, [data.products]);
  const availableCategories = [...new Set(courtVendors.flatMap(stall =>
    (menus.get(stall.id) ?? []).map(item => item.category)))].sort();
  const selectedCategory = availableCategories.includes(category) ? category : "All";
  const needle = query.trim().toLowerCase();
  const vendors = courtVendors.filter(stall => {
    const menu = menus.get(stall.id) ?? [];
    const matchesStall = `${stall.name} ${stall.cuisine} ${stall.location}`.toLowerCase().includes(needle);
    return menu.some(item => (selectedCategory === "All" || item.category === selectedCategory) && (matchesStall || item.name.toLowerCase().includes(needle)))
      || (selectedCategory === "All" && matchesStall);
  });
  return <>
    {home ?
      <section className="hero">
        <div className="mobile-hero-copy">
          <span className="hero-chip"><span /> {selectedCourt.name}{selectedCourt.id === defaultFoodCourt ? " Food Court" : ""}{courtVendors.length > 0 && ` · ${courtVendors.length} stalls`}</span>
          <h1>Your break. <em>Made delicious.</em></h1>
          <p>{homePurpose}</p>
        </div>
        <div className="hero-copy">
          <span className="hero-chip"><span /> Campus pickup at LPU</span>
          <h1>Campus food.<br /><em>Less waiting.</em></h1>
          <p>{homePurpose}</p>
          <div className="hero-actions"><Link className="button" href="/order-online">Order Online <ArrowRight size={17} /></Link>
            <a className="button secondary" href="#campus-vendors">Explore vendors</a></div>
        </div>
        <VendorSlider key={selectedCourt.id} vendors={courtVendors} court={selectedCourt.name} />
      </section> :
      <section className="page-heading order-intro">
        <span className="eyebrow"><MapPin size={15} /> {selectedCourt.name} · Lovely Professional University</span>
        <h1>{court ? "Campus Food Courts" : "Order Online"}</h1>
        <p>Choose a café or food vendor to see its menu, then select a pickup time at checkout.</p>
      </section>}
    {catalogUnavailable && <p className="notice" role="status" id="campus-vendors">Campus menus are temporarily unavailable. Try again shortly.</p>}
    {!catalogUnavailable && data.orderingPaused && <p className="notice" role="status">Campus ordering is paused. You can still browse the menus.</p>}
    {!catalogUnavailable && <div className="explore-layout" id="campus-vendors">
      <div className="discover">
        <label className="search"><Search size={23} /><input type="search" placeholder="Find a stall or a dish" aria-label="Find a stall or a dish" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <h2 className="filter-heading">Categories</h2>
        <div className="chips" aria-label="Filter by category">
          {["All", ...availableCategories].map(item => <button key={item} aria-pressed={selectedCategory === item} onClick={() => setCategory(item)}>{item}</button>)}
        </div>
      </div>
      <div className="explore-results">
        <div className="section-head"><div><h2>{home ? "Campus cafés & food vendors" : "Choose a vendor"} <span>({vendors.length})</span></h2><p>{home ? `Browse pickup options at ${selectedCourt.name}.` : "Select a vendor to view its menu."}</p></div></div>
        <StallGrid key={selectedCourt.id} vendors={vendors} first={courtVendors[0]?.id} menus={menus} />
        {!courtVendors.length ? <Empty title="No vendors listed at this food court yet">
          {otherCourts.length > 0 && <>
            <p>Choose another food court to browse available vendors.</p>
            <div className="chips">{otherCourts.map(court => <button type="button" className="button secondary" key={court.id} disabled={!ready}
              onClick={() => update(current => ({ ...current, foodCourt: court.id }))}>Show {court.name} vendors</button>)}</div>
          </>}
        </Empty> : !vendors.length && <Empty title="No stalls found"><p>Try a different dish or category.</p><button className="button secondary" onClick={() => { setQuery(""); setCategory("All"); }}>Clear filters</button></Empty>}
      </div>
    </div>}
    {home && <>
      {!catalogUnavailable && <div className="desktop-home-guide"><HomeGuide court={selectedCourt.name} vendors={courtVendors} products={data.products} /></div>}
      <CampusReviews siteKey={siteKey} />
    </>}
  </>;
}

function VendorSlider({ vendors, court }: { vendors: Stall[]; court: string }) {
  const [position, setPosition] = useState(0);
  const ready = usePreviewReady();
  if (!vendors.length) return null;
  const active = vendors[position % vendors.length];
  const move = (step: number) => setPosition(current => (current + vendors.length + step) % vendors.length);
  return <section className="hero-feature" aria-label="Featured campus vendors">
    <Photo name={active.photo} key={active.id} lazy />
    <div className="hero-feature-caption">
      <div aria-live="polite">
        <p className="row"><MapPin size={15} />{court}</p>
        <strong>{active.name}</strong>
      </div>
      {vendors.length > 1 && <div className="hero-feature-controls">
        <button type="button" aria-label="Previous vendor" onClick={() => move(-1)} disabled={!ready}><ChevronLeft size={20} /></button>
        <button type="button" aria-label="Next vendor" onClick={() => move(1)} disabled={!ready}><ChevronRight size={20} /></button>
      </div>}
    </div>
  </section>;
}

function About() {
  return <article className="about-page">
    <header className="about-intro">
      <div>
        <h1>About CampusBite</h1>
        <h2>More time for your break.</h2>
        <p>CampusBite connects LPU students with campus cafés, food stalls, and shops. Our goal is to save you time between classes by helping you find what’s available, order ahead, and pick up at your chosen time.</p>
        <Link className="button" href="/order-online">Browse campus vendors <ArrowRight size={17} /></Link>
      </div>
      <Photo name="punjab" />
    </header>
    <section className="panel panel-pad stack">
      <h2>How we save you time</h2>
      <p>Choose a vendor, browse its menu, and select a pickup window at checkout. You can track your order and head to the stall once it’s ready, so you spend less of your break standing in line.</p>
    </section>
    <section className="panel panel-pad stack">
      <h2>How CampusBite started</h2>
      <p>CampusBite was started by a first-year B.Tech Computer Science and Engineering student who wanted to make campus food easier to fit between classes.</p>
    </section>
  </article>;
}
function StallGrid({ vendors, first, menus }: {
  vendors: Stall[]; first?: string; menus: Map<string, Product[]>;
}) {
  // Only pickup estimates need the clock. Keep search, reviews and the hero out of the tick.
  const now = previewTime(usePreview(), useClock());
  const grid = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState(first);
  useEffect(() => {
    // Keep one public shell eligible. Wait for scrolling to settle before switching
    // so a quick swipe through the directory doesn't request every stall.
    let timer: ReturnType<typeof setTimeout>;
    function afterScroll() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const card = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.closest<HTMLElement>(".stall-card");
        if (card && grid.current?.contains(card)) setTarget(card.dataset.stall);
      }, 160);
    }
    window.addEventListener("scroll", afterScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", afterScroll);
      clearTimeout(timer);
    };
  }, []);
  return <div className="stall-grid" ref={grid}>
    {vendors.map(stall => <StallCard key={stall.id} warm={stall.id === target} stall={stall} now={now} products={menus.get(stall.id) ?? []} />)}
  </div>;
}

function StallCard({ stall, now, warm, products }: { stall: Stall; now: number; warm: boolean; products: Product[] }) {
  const data = usePreview();
  const menu = products.filter(item => !item.soldOut);
  const fastest = menu.reduce<Product | undefined>((item, candidate) => !item || candidate.prep < item.prep ? candidate : item, undefined);
  const firstSlot = now && fastest && !data.orderingPaused
    ? pickupSlots(stall, [{ prep: fastest.prep, qty: 1 }], data.live ? [] : data.orders, now)[0]
    : undefined;
  const pickupLabel = data.live ? "Estimated pickup from" : "Pickup from";
  const price = menu.length ? Math.min(...menu.map(item => item.price)) : null;
  return <Link className="stall-card" data-stall={stall.id} href={`/stalls/${stall.id}`} prefetch={warm ? null : false}>
    <div className="stall-image"><Photo name={stall.photo} /><span className="stall-location">{stall.location.split(" · ")[0]}</span>
      <Status tone={firstSlot ? "good" : ""}>{firstSlot ? (data.live ? "Scheduled pickup" : "Pickup available") : "Browse menu"}</Status></div>
    <div className="stall-body">
      <div className="row between"><h3>{stall.name}</h3>{price !== null && <strong className="from">From {money(price)}</strong>}</div>
      <p>{stall.cuisine}</p>
      <div className="pickup-label"><Zap size={17} /> {firstSlot ? `${pickupLabel} ${slotLabel(firstSlot)}` : "See stall hours"} <ArrowRight size={16} className="push" /></div>
      <p className="food-list"><Utensils size={15} /> {menu.slice(0, 2).map(item => item.name).join(", ") || "Menu updates coming soon"}</p>
    </div>
    <NavigationHint immediate menu />
  </Link>;
}

function ProductDetail({ id }: { id?: string }) {
  const data = usePreview();
  const product = data.products.find(item => item.id === id && !item.archived);
  const stall = data.stalls.find(item => item.id === product?.stall && item.approval === "Approved");
  if (!stall || !product) return <Empty title="Item unavailable"><Link className="button" href="/">Explore stalls</Link></Empty>;
  return <div className="narrow product-page"><Back href={`/stalls/${stall.id}`}>{stall.name}</Back><article className="panel product-detail">
    <Photo name={product.photo} /><div className="panel-pad">
      <p className="eyebrow">{product.category}</p><h1>{product.name}</h1>
      <p>{product.description}</p><p><Status tone="good">{product.diet}</Status></p>
      <div className="row between"><h2>{money(product.price)}</h2><Quantity product={product} /></div>
    </div>
  </article></div>;
}
